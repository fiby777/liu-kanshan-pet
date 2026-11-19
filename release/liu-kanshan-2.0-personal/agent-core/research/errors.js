export class ResearchError extends Error {
  constructor(code, message, { status = 400, details = null } = {}) {
    super(message);
    this.name = "ResearchError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isResearchError(value) {
  return value instanceof ResearchError || value?.name === "ResearchError";
}
