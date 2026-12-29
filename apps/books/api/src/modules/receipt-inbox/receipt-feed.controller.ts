import { Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../auth/guards/suite-auth.guard';
import { svcAuthorized } from '../svc/svc.service';
import { ReceiptFeedDto } from './receipt-inbox.dto';
import { ReceiptInboxService } from './receipt-inbox.service';

@ApiExcludeController()
@Public()
@Controller('svc/receipts')
export class ReceiptFeedController {
  constructor(private readonly receipts: ReceiptInboxService) {}

  @Post()
  @HttpCode(200)
  handOver(@Headers('authorization') auth: string | undefined, @Body() body: ReceiptFeedDto) {
    if (!svcAuthorized(auth)) throw new UnauthorizedException();
    return this.receipts.handOver(body);
  }
}
