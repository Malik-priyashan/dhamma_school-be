import { Module } from '@nestjs/common';
import { StudentFormNavigationController } from './student-form-navigation.controller';

@Module({
  controllers: [StudentFormNavigationController],
})
export class StudentFormNavigationModule {}
