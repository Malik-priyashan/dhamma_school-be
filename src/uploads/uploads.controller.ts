import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Redirect,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthGuard } from '../auth/guards/auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MAX_UPLOAD_BYTES, UploadsService } from './uploads.service';

type AuthenticatedRequest = Request & { user: { sub: string; role: string } };
const uploadFileOptions = {
  limits: {
    fileSize: MAX_UPLOAD_BYTES + 1,
    files: 1,
    fields: 1,
    fieldSize: 1024,
  },
};

@Controller('student/:studentId/uploads')
@UseGuards(AuthGuard, RolesGuard)
@Roles('STUDENT', 'ADMIN')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Get()
  list(
    @Req() req: AuthenticatedRequest,
    @Param('studentId', ParseUUIDPipe) studentId: string,
  ) {
    return this.uploadsService.list(studentId, req.user);
  }

  @Post()
  @Roles('STUDENT')
  @UseInterceptors(FileInterceptor('file', uploadFileOptions))
  create(
    @Req() req: AuthenticatedRequest,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body('title') title: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.uploadsService.create(studentId, req.user, title, file?.buffer);
  }

  @Patch(':uploadId')
  @UseInterceptors(FileInterceptor('file', uploadFileOptions))
  update(
    @Req() req: AuthenticatedRequest,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Body('title') title: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.uploadsService.update(
      studentId,
      uploadId,
      req.user,
      title,
      file?.buffer,
    );
  }

  @Delete(':uploadId')
  @HttpCode(204)
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
  ) {
    return this.uploadsService.remove(studentId, uploadId, req.user);
  }

  @Get(':uploadId/file')
  @Redirect()
  @Header('Referrer-Policy', 'no-referrer')
  async open(
    @Req() req: AuthenticatedRequest,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
  ) {
    const url = await this.uploadsService.getFileUrl(
      studentId,
      uploadId,
      req.user,
    );
    return { url };
  }
}
