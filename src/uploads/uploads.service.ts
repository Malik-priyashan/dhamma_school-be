import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const documentFields = {
  id: true,
  title: true,
  mimeType: true,
  createdAt: true,
  cloudinaryAssetId: true,
} as const;

type Viewer = { sub: string; role: string };

function documentResponse({
  cloudinaryAssetId,
  ...document
}: Prisma.UploadGetPayload<{ select: typeof documentFields }>) {
  return {
    ...document,
    fileVersion: createHash('sha256')
      .update(cloudinaryAssetId)
      .digest('hex')
      .slice(0, 16),
  };
}

function documentTitle(input: unknown) {
  const title = typeof input === 'string' ? input.trim() : '';
  if (!title || title.length > 120) {
    throw new BadRequestException('Enter a title between 1 and 120 characters');
  }
  return title;
}

function cloudinaryConfig() {
  const {
    CLOUDINARY_CLOUD_NAME: cloudName,
    CLOUDINARY_API_KEY: key,
    CLOUDINARY_API_SECRET: secret,
  } = process.env;
  if (!cloudName || !key || !secret) {
    throw new ServiceUnavailableException('Document storage is not configured');
  }
  return {
    baseUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}`,
    key,
    secret,
  };
}

function signedParams(
  params: Record<string, string>,
  config: ReturnType<typeof cloudinaryConfig>,
) {
  const values = {
    ...params,
    timestamp: String(Math.floor(Date.now() / 1000)),
  };
  const payload = Object.entries(values)
    .sort()
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const signature = createHash('sha256')
    .update(payload + config.secret)
    .digest('hex');
  return { ...values, api_key: config.key, signature };
}

function identifyFile(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-')
    return { mimeType: 'application/pdf', extension: 'pdf', resource: 'raw' };
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff')
    return { mimeType: 'image/jpeg', extension: 'jpg', resource: 'image' };
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return { mimeType: 'image/png', extension: 'png', resource: 'image' };
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: 'webp', resource: 'image' };
  }
  const gifHeader = bytes.subarray(0, 6).toString('latin1');
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a')
    return { mimeType: 'image/gif', extension: 'gif', resource: 'image' };
  throw new UnprocessableEntityException(
    'Only PDF, JPEG, PNG, WebP, and GIF files are allowed',
  );
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async requireStudent(studentId: string, viewer: Viewer) {
    const student = await this.prisma.student.findFirst({
      where: {
        id: studentId,
        ...(viewer.role === 'ADMIN' ? {} : { userId: viewer.sub }),
      },
      select: { id: true },
    });
    if (!student) throw new NotFoundException('Student not found');
  }

  async list(studentId: string, viewer: Viewer) {
    await this.requireStudent(studentId, viewer);
    const uploads = await this.prisma.upload.findMany({
      where: { studentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: documentFields,
    });
    return uploads.map(documentResponse);
  }

  async create(
    studentId: string,
    viewer: Viewer,
    inputTitle: unknown,
    bytes?: Buffer,
  ) {
    if (viewer.role !== 'STUDENT')
      throw new ForbiddenException('Only students can upload documents');
    await this.requireStudent(studentId, viewer);
    const title = documentTitle(inputTitle);
    const id = randomUUID();
    const file = await this.uploadFile(bytes, id);
    try {
      const upload = await this.prisma.upload.create({
        data: { id, studentId, title, ...file },
        select: documentFields,
      });
      return documentResponse(upload);
    } catch (error) {
      await this.cleanUpUnreferencedFile(file.cloudinaryAssetId);
      throw error;
    }
  }

  async update(
    studentId: string,
    uploadId: string,
    viewer: Viewer,
    inputTitle: unknown,
    bytes?: Buffer,
  ) {
    await this.requireStudent(studentId, viewer);
    const title = documentTitle(inputTitle);
    if (bytes !== undefined) {
      const existing = await this.prisma.upload.findFirst({
        where: { id: uploadId, studentId },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException('Document not found');
    }
    // Upload first so a failed replacement leaves the current file available.
    const replacement =
      bytes === undefined ? undefined : await this.uploadFile(bytes);
    try {
      const { upload, previous } = await this.prisma.$transaction(
        async (tx) => {
          const previous = await this.lockDocument(
            tx,
            studentId,
            uploadId,
            viewer,
          );
          const upload = await tx.upload.update({
            where: { id: uploadId },
            data: { title, ...replacement },
            select: documentFields,
          });
          return { upload, previous };
        },
        { timeout: 12_000 },
      );
      if (replacement)
        await this.cleanUpUnreferencedFile(previous.cloudinaryAssetId);
      return documentResponse(upload);
    } catch (error) {
      if (replacement)
        await this.cleanUpUnreferencedFile(replacement.cloudinaryAssetId);
      throw error;
    }
  }

  async remove(studentId: string, uploadId: string, viewer: Viewer) {
    await this.prisma.$transaction(
      async (tx) => {
        const upload = await this.lockDocument(tx, studentId, uploadId, viewer);
        // Hold the row lock so a replacement cannot publish a file during deletion.
        await this.destroyCloudFile('asset', {
          asset_id: upload.cloudinaryAssetId,
        });
        await tx.upload.delete({ where: { id: uploadId } });
      },
      { timeout: 12_000 },
    );
  }

  private async lockDocument(
    tx: Prisma.TransactionClient,
    studentId: string,
    uploadId: string,
    viewer: Viewer,
  ) {
    const [upload] = await tx.$queryRaw<{ cloudinaryAssetId: string }[]>`
      SELECT u."cloudinaryAssetId"
      FROM "uploads" u
      JOIN "Student" s ON s."id" = u."studentId"
      WHERE u."id" = ${uploadId} AND u."studentId" = ${studentId}
        AND (${viewer.role === 'ADMIN'} OR s."userId" = ${viewer.sub})
      FOR UPDATE OF u
    `;
    if (!upload) throw new NotFoundException('Document not found');
    return upload;
  }

  private async uploadFile(bytes: Buffer | undefined, id = randomUUID()) {
    if (!bytes?.length)
      throw new UnprocessableEntityException('Choose a file to upload');
    if (bytes.length > MAX_UPLOAD_BYTES)
      throw new PayloadTooLargeException('Files must be 4 MB or smaller');

    const { mimeType, extension, resource } = identifyFile(bytes);
    const publicId =
      'student-documents/' + id + (resource === 'raw' ? '.' + extension : '');
    const cloudinary = cloudinaryConfig();
    const asset = { public_id: publicId, type: 'authenticated' };
    const form = new FormData();
    for (const [name, value] of Object.entries(
      signedParams({ ...asset, overwrite: 'false' }, cloudinary),
    )) {
      form.set(name, value);
    }
    form.set(
      'file',
      new Blob([Uint8Array.from(bytes)], { type: mimeType }),
      `document.${extension}`,
    );

    try {
      const response = await fetch(`${cloudinary.baseUrl}/${resource}/upload`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok)
        throw new Error(`Cloudinary returned ${response.status}`);
      const cloudFile: { asset_id?: string; secure_url?: string } =
        await response.json();
      if (
        typeof cloudFile.asset_id !== 'string' ||
        !cloudFile.asset_id ||
        typeof cloudFile.secure_url !== 'string' ||
        !cloudFile.secure_url
      )
        throw new Error('Cloudinary returned incomplete asset details');
      return {
        mimeType,
        cloudinaryAssetId: cloudFile.asset_id,
        cloudinaryUrl: cloudFile.secure_url,
      };
    } catch (error) {
      this.logger.warn(`Document upload failed (${id}): ${String(error)}`);
      try {
        await this.destroyCloudFile(resource, asset);
      } catch {
        this.logger.warn(`Could not remove incomplete upload ${publicId}`);
      }
      throw new BadGatewayException(
        'Document storage could not accept the file',
      );
    }
  }

  async getFileUrl(studentId: string, uploadId: string, viewer: Viewer) {
    await this.requireStudent(studentId, viewer);
    const upload = await this.prisma.upload.findFirst({
      where: { id: uploadId, studentId },
      select: { cloudinaryAssetId: true },
    });
    if (!upload) throw new NotFoundException('Document not found');

    const cloudinary = cloudinaryConfig();
    const params = signedParams(
      {
        asset_id: upload.cloudinaryAssetId,
        expires_at: String(Math.floor(Date.now() / 1000) + 120),
      },
      cloudinary,
    );
    return `${cloudinary.baseUrl}/asset/download?${new URLSearchParams(params)}`;
  }

  private async cleanUpUnreferencedFile(assetId: string) {
    try {
      // If a database response was lost after a commit, preserve the linked file.
      const document = await this.prisma.upload.findUnique({
        where: { cloudinaryAssetId: assetId },
        select: { id: true },
      });
      if (!document)
        await this.destroyCloudFile('asset', { asset_id: assetId });
    } catch {
      this.logger.warn(
        `Could not clean up unreferenced document asset ${assetId}`,
      );
    }
  }

  private async destroyCloudFile(
    resource: string,
    asset: Record<string, string>,
  ) {
    const cloudinary = cloudinaryConfig();
    try {
      const response = await fetch(
        `${cloudinary.baseUrl}/${resource}/destroy`,
        {
          method: 'POST',
          body: new URLSearchParams(
            signedParams({ ...asset, invalidate: 'true' }, cloudinary),
          ),
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (!response.ok)
        throw new Error(`Cloudinary returned ${response.status}`);
      const body: { result?: string } = await response.json();
      if (body.result !== 'ok' && body.result !== 'not found') {
        throw new Error('Cloudinary did not confirm deletion');
      }
    } catch (error) {
      this.logger.warn(
        `Document storage rejected asset deletion: ${String(error)}`,
      );
      throw new BadGatewayException(
        'Document storage could not remove the file',
      );
    }
  }
}
