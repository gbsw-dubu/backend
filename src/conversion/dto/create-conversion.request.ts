import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateConversionRequest {
  @IsString({ message: 'youtubeUrl은 문자열이어야 합니다.' })
  @IsNotEmpty({ message: 'youtubeUrl이 비어 있습니다.' })
  @MaxLength(2048, { message: 'youtubeUrl이 너무 깁니다. (최대 2048자)' })
  youtubeUrl!: string;
}
