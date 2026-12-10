import { Body, Controller, Delete, Get, Param, ParseFilePipeBuilder, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Permission } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { ChurchId, CurrentUser, RequirePermissions } from '../common/decorators';
import { ImportsService } from './imports.service';
import { parseOptions } from './options';

const FILE = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const REQUIRED = new ParseFilePipeBuilder().build({ fileIsRequired: true });

/** Migración desde planillas de Excel. El archivo se envía en cada paso y nunca se guarda. */
@RequirePermissions(Permission.MEMBERS_EDIT, Permission.FINANCE_EDIT)
@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  history(@ChurchId() churchId: string, @CurrentUser() user: AuthUser) {
    return this.imports.history(churchId, user);
  }

  /** Interpreta la planilla y muestra qué se importaría, sin guardar nada. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('analyze')
  @UseInterceptors(FILE)
  analyze(@ChurchId() churchId: string, @CurrentUser() user: AuthUser, @UploadedFile(REQUIRED) file: Express.Multer.File, @Body('options') options?: string) {
    return this.imports.analyze(churchId, user, file, parseOptions(options));
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @UseInterceptors(FILE)
  commit(
    @ChurchId() churchId: string,
    @CurrentUser() user: AuthUser,
    @UploadedFile(REQUIRED) file: Express.Multer.File,
    @Body('options') options?: string,
    @Body('fingerprint') fingerprint?: string,
  ) {
    return this.imports.commit(churchId, user, file, parseOptions(options), fingerprint);
  }

  /** Deshace una importación: elimina lo que creó. */
  @Delete(':id')
  undo(@ChurchId() churchId: string, @CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.imports.undo(churchId, user, id);
  }
}
