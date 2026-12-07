import { Module } from '@nestjs/common';
import { ConfigModule } from './common/config/config.module.js';
import { PrismaModule } from './common/prisma/prisma.module.js';
import { ConversionModule } from './conversion/conversion.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [ConfigModule, PrismaModule, ConversionModule],
  controllers: [HealthController],
})
export class AppModule {}
