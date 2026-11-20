export class LearningError extends Error {
  constructor(code, message, { status = 400, details = null } = {}) {
    super(message);
    this.name = "LearningError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isLearningError(error) {
  return error instanceof LearningError || Boolean(error && error.name === "LearningError");
}
