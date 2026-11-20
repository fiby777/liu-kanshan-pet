/**
 * 阶段三十五：个人知识库错误类型。
 *
 * 错误只暴露稳定的 code / 文案；不携带正文、Key 或内部路径。
 */
export class KBError extends Error {
  constructor(code, message, { status = 400, details = null } = {}) {
    super(message);
    this.name = "KBError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isKBError(error) {
  return error instanceof KBError;
}
