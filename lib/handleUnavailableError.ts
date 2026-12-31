export class HandleUnavailableError extends Error {
  constructor() {
    super("That handle isn't available.");
    this.name = "HandleUnavailableError";
  }
}
