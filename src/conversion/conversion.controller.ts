import { Body, Controller, Get, HttpStatus, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../common/config/app-config.js';
import { clientIp } from '../common/http/client-ip.js';
import { PostRateLimitGuard } from '../common/guard/post-rate-limit.guard.js';
import { ConversionService } from './conversion.service.js';
import { type ConversionResponse, toConversionResponse } from './dto/conversion.response.js';
import { CreateConversionRequest } from './dto/create-conversion.request.js';

@Controller('api/v1/conversions')
export class ConversionController {
  constructor(
    private readonly conversionService: ConversionService,
    private readonly config: AppConfig,
  ) {}

  /**
   * 변환을 요청한다.
   * - 200: 이미 끝난 결과를 그대로 돌려줄 때 (cached: true)
   * - 202: 새로 만들었거나 처리 중인 작업 (cached: false). Location으로 조회 경로를 알려준다.
   */
  @Post()
  @UseGuards(PostRateLimitGuard)
  async create(
    @Body() request: CreateConversionRequest,
    @Req() httpRequest: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConversionResponse> {
    const ip = clientIp(httpRequest, this.config.trustProxy > 0);
    const { conversion, outcome } = await this.conversionService.requestConversion(request.youtubeUrl, ip);
    const cached = outcome === 'CACHED';

    if (!cached) {
      response.status(HttpStatus.ACCEPTED).location(`/api/v1/conversions/${conversion.id}`);
    } else {
      response.status(HttpStatus.OK);
    }
    return toConversionResponse(conversion, { cached });
  }

  @Get(':conversionId')
  async findOne(@Param('conversionId') conversionId: string): Promise<ConversionResponse> {
    return toConversionResponse(await this.conversionService.getConversion(conversionId));
  }
}
