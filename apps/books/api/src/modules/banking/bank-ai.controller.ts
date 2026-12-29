import { Body, Controller, Get, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../auth/guards/suite-auth.guard';
import { svcAuthorized } from '../svc/svc.service';
import { BankAutoCategorizeService } from './bank-autocat.service';

@ApiExcludeController()
@Public()
@Controller('svc/bank-suggestions')
export class BankAiController {
  constructor(private readonly suggestions: BankAutoCategorizeService) {}

  @Get()
  async job(@Headers('authorization') auth: string | undefined) {
    this.check(auth);
    return { job: await this.suggestions.job(process.env.BOOKS_BANK_AI_COMPANY || '') };
  }

  @Post()
  @HttpCode(200)
  async answer(@Headers('authorization') auth: string | undefined, @Body() body: unknown) {
    this.check(auth);
    return this.suggestions.answer(process.env.BOOKS_BANK_AI_COMPANY || '', body);
  }

  private check(auth: string | undefined) {
    if (!svcAuthorized(auth, process.env.BOOKS_BANK_AI_TOKEN || '')) throw new UnauthorizedException();
  }
}
