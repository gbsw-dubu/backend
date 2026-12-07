import { ConversionStatus } from '../../generated/prisma/enums.js';

export { ConversionStatus };

const TERMINAL_STATUSES: readonly ConversionStatus[] = [ConversionStatus.COMPLETED, ConversionStatus.FAILED];

/** COMPLETED·FAILED는 더 이상 바뀌지 않는다. */
export function isTerminal(status: ConversionStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function inProgressStatuses(): ConversionStatus[] {
  return Object.values(ConversionStatus).filter((status) => !isTerminal(status));
}

/** 앱이 다음 조회까지 기다릴 시간. 음원 인식은 오래 걸리므로 간격을 늘린다. 종료 상태면 null. */
export function pollAfterMs(status: ConversionStatus): number | null {
  if (isTerminal(status)) return null;
  return status === ConversionStatus.RECOGNIZING ? 5000 : 2000;
}
