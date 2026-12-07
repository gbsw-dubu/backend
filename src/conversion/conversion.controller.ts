import { Body, Controller, Get, HttpStatus, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { PostRateLimitGuard } from '../common/guard/post-rate-limit.guard.js';
import { ConversionService } from './conversion.service.js';
import { type ConversionResponse, toConversionResponse } from './dto/conversion.response.js';
import { CreateConversionRequest } from './dto/create-conversion.request.js';

@Controller('api/v1/conversions')
export class ConversionController {
  constructor(private readonly conversionService: ConversionService) {}

  /**
   * 변환을 요청한다.
   * - 200: 이미 끝난 결과를 그대로 돌려줄 때 (cached: true)
   * - 202: 새로 만들었거나 처리 중인 작업 (cached: false). Location으로 조회 경로를 알려준다.
   */
  @Post()
  @UseGuards(PostRateLimitGuard)
  async create(
    @Body() request: CreateConversionRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ConversionResponse> {
    const { conversion, outcome } = await this.conversionService.requestConversion(request.youtubeUrl);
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
