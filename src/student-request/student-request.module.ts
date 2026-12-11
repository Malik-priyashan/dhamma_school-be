import { Module } from '@nestjs/common';
import { StudentRequestService } from './student-request.service';
import { StudentRequestController } from './student-request.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { RegistrationPaymentModule } from '../registration-payment/registration-payment.module';

@Module({
  imports: [PrismaModule, RegistrationPaymentModule],
  controllers: [StudentRequestController],
  providers: [StudentRequestService],
})
export class StudentRequestModule {}
