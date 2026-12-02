import { Module } from '@nestjs/common';
import { WorshipController } from './worship.controller';
import { WorshipLibraryService } from './worship-library.service';
import { WorshipLiveHub } from './worship-live.hub';
import { WorshipServicesService } from './worship-services.service';
import { WorshipSlidesService } from './worship-slides.service';

/** Escenario: proyección de letras, acordes para los músicos y medios del culto. */
@Module({
  controllers: [WorshipController],
  providers: [WorshipLibraryService, WorshipServicesService, WorshipSlidesService, WorshipLiveHub],
})
export class WorshipModule {}
