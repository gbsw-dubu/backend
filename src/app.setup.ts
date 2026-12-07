import { join } from 'node:path';
import { type ValidationError, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppConfig } from './common/config/app-config.js';
import { ApiExceptionFilter } from './common/error/api-exception.filter.js';
import { ApiException } from './common/error/api.exception.js';

/** main.ts와 e2e 테스트가 같은 설정으로 앱을 띄우도록 한곳에 모은다. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(AppConfig);

  // 프록시 뒤에서 req.ip가 실제 클라이언트 IP가 되도록 한다. (요청 수 제한에 쓴다)
  app.set('trust proxy', config.trustProxy);
  // 모바일 앱·웹 어디서든 부를 수 있게 연다. 쿠키·인증을 쓰지 않는 API라 출처를 가리지 않는다.
  app.enableCors();
  app.useStaticAssets(join(import.meta.dirname, '..', 'public'));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(new ValidationPipe({ transform: true, exceptionFactory: toInvalidRequest }));
}

function toInvalidRequest(errors: ValidationError[]): ApiException {
  const [first] = errors;
  const message = Object.values(first?.constraints ?? {})[0] ?? '요청 값이 올바르지 않습니다.';
  return ApiException.invalidRequest(message, first && { field: first.property });
}
