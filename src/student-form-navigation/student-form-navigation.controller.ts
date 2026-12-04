import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseEnumPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthGuard } from '../auth/guards/auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';

enum StudentForm {
  PrefectBoard = 'prefectBoard',
  Announcing = 'announcing',
}

class UpdateStudentFormNavigationDto {
  @IsBoolean()
  enabled: boolean;
}

@Controller('student-form-navigation')
export class StudentFormNavigationController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async getSettings() {
    const rows = await this.prisma.studentFormNavigation.findMany();
    return {
      prefectBoard:
        rows.find(({ form }) => form === StudentForm.PrefectBoard)?.enabled ??
        true,
      announcing:
        rows.find(({ form }) => form === StudentForm.Announcing)?.enabled ??
        true,
    };
  }

  @Patch(':form')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('ADMIN')
  @HttpCode(204)
  async updateSetting(
    @Param('form', new ParseEnumPipe(StudentForm)) form: StudentForm,
    @Body() { enabled }: UpdateStudentFormNavigationDto,
  ) {
    await this.prisma.studentFormNavigation.upsert({
      where: { form },
      create: { form, enabled },
      update: { enabled },
    });
  }
}
