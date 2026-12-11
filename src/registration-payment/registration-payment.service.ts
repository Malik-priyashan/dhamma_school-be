import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRegistrationPaymentDto } from './dto/create-registration-payment.dto';

const globalPayment = { studentRequestId: null, studentId: null };
const newestFirst = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
const paymentFields = { id: true, amount: true, createdAt: true };

@Injectable()
export class RegistrationPaymentService {
  constructor(private prisma: PrismaService) {}

  async createPayment(dto: CreateRegistrationPaymentDto) {
    if (!dto || typeof dto.amount !== 'number') {
      throw new BadRequestException('Invalid payment payload');
    }

    // Create a record of this global payment update
    const payment = await this.prisma.registrationPayment.create({
      data: {
        amount: dto.amount,
      },
    });

    return {
      message: 'New registration payment amount set successfully.',
      payment,
    };
  }

  async getLatestPaymentAmount() {
    const latestPayment = await this.prisma.registrationPayment.findFirst({
      where: globalPayment,
      orderBy: [...newestFirst],
      select: { id: true, amount: true },
    });

    return latestPayment ?? { id: null, amount: 0 };
  }

  listPayments(asOf?: Date) {
    return this.prisma.registrationPayment.findMany({
      where: {
        ...globalPayment,
        createdAt: asOf ? { lte: asOf } : undefined,
      },
      orderBy: [...newestFirst],
      select: paymentFields,
    });
  }

  async deletePayment(id: string) {
    const { count } = await this.prisma.registrationPayment.deleteMany({
      where: { ...globalPayment, id },
    });

    if (count === 0) {
      throw new NotFoundException('Registration fee not found');
    }
  }

  async getAmountForApplication(
    amount?: number,
    paymentId?: string,
  ): Promise<number> {
    const configured = paymentId
      ? await this.prisma.registrationPayment.findFirst({
          where: { ...globalPayment, id: paymentId },
          select: { amount: true },
        })
      : await this.getLatestPaymentAmount();

    if (configured && (amount == null || configured.amount === amount)) {
      return configured.amount;
    }

    throw new BadRequestException(
      'The registration fee is no longer available. Go back one step and reopen the fee step before submitting.',
    );
  }
}
