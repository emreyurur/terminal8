import {
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";

@Catch()
export class GlobalExceptionFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : "Internal server error";

    // Log the error centrally (can integrate with Winston/Pino here)
    if (status === HttpStatus.INTERNAL_SERVER_ERROR) {
      console.error(exception);
    }

    const payload =
      typeof message === "object" ? (message as Record<string, unknown>) : {};
    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      message: payload.message ?? message,
      ...(typeof payload.code === "string" && { code: payload.code }),
      ...(typeof payload.retryable === "boolean" && {
        retryable: payload.retryable,
      }),
      ...(typeof payload.hash === "string" && { hash: payload.hash }),
      ...(typeof payload.preparationId === "string" && {
        preparationId: payload.preparationId,
      }),
    });
  }
}
