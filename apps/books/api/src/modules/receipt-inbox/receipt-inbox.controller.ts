import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res, SetMetadata, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ROLES_KEY, RolesGuard, UserRole } from '../auth/guards/roles.guard';
import { SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import type { ExpenseUser } from '../expense/expense.service';
import { AttachReceiptsDto, ChangeReceiptDto, ImportReceiptsDto, ReceiptExpenseDto } from './receipt-inbox.dto';
import { ReceiptInboxService } from './receipt-inbox.service';

type Authed = { user: ExpenseUser };

@ApiTags('receipts')
@ApiBearerAuth()
@Controller('organizations/:organizationId/receipts')
@UseGuards(SuiteAuthGuard, RolesGuard)
@SetMetadata(ROLES_KEY, [UserRole.ADMIN, UserRole.ACCOUNTANT])
export class ReceiptInboxController {
  constructor(private readonly receipts: ReceiptInboxService) {}

  @Get()
  @ApiOperation({ summary: 'Receipts by status, with the bank line each new one most likely belongs to' })
  list(@Param('organizationId') org: string, @Query('status') status?: string) {
    return this.receipts.list(org, status);
  }

  @Get('missing')
  @ApiOperation({ summary: 'Money that left the bank with no receipt behind it' })
  missing(@Param('organizationId') org: string) {
    return this.receipts.missing(org);
  }

  @Post('import')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add receipts gathered elsewhere; ones already here are skipped' })
  import(@Param('organizationId') org: string, @Body() dto: ImportReceiptsDto, @Req() req: Authed) {
    return this.receipts.import(org, dto.items, req.user);
  }

  @Post('check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Read the receipts mailbox now' })
  check(@Param('organizationId') org: string) {
    return this.receipts.check(org);
  }

  @Post('attach')
  @HttpCode(200)
  @ApiOperation({ summary: 'Attach receipts to bank lines' })
  attach(@Param('organizationId') org: string, @Body() dto: AttachReceiptsDto, @Req() req: Authed) {
    return this.receipts.attach(org, dto.pairs, req.user);
  }

  @Get(':id/files/:fileId')
  @ApiOperation({ summary: 'Open a receipt file' })
  async file(
    @Param('organizationId') org: string,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.receipts.file(org, id, fileId);
    res.set({
      'Content-Type': f.mimeType === 'text/plain' ? 'text/plain; charset=utf-8' : f.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    });
    return new StreamableFile(f.data);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Correct a receipt: whose it is, its amount, vendor, date or note' })
  change(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: ChangeReceiptDto, @Req() req: Authed) {
    return this.receipts.change(org, id, dto, req.user);
  }

  @Post(':id/expense')
  @HttpCode(200)
  @ApiOperation({ summary: 'Submit the receipt as an expense, for something not paid from the company bank' })
  expense(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: ReceiptExpenseDto, @Req() req: Authed) {
    return this.receipts.toExpense(org, id, dto, req.user);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set a receipt aside' })
  dismiss(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.receipts.dismiss(org, id, req.user);
  }

  @Post(':id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Detach a receipt, or bring back one that was set aside' })
  release(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.receipts.release(org, id, req.user);
  }
}
