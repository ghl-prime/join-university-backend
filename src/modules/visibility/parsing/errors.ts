/** Thrown by provider-response parsers when the payload does not have the expected shape. */
export class UnexpectedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnexpectedResponseError';
  }
}
