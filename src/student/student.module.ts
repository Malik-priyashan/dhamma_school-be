import { Module } from '@nestjs/common';
import { StudentService } from './student.service';
import { StudentController } from './student.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { RegistrationPaymentModule } from '../registration-payment/registration-payment.module';

@Module({
  imports: [PrismaModule, RegistrationPaymentModule],
  controllers: [StudentController],
  providers: [StudentService],
})
export class StudentModule {}
