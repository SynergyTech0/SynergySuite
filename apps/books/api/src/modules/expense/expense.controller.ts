import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ExpenseService, type ExpenseUser } from './expense.service';
import { CreateExpenseDto, ReimburseDto, RejectExpenseDto, UpdateExpenseDto } from './expense.dto';

type Authed = { user: ExpenseUser };

@ApiTags('expenses')
@ApiBearerAuth()
@Controller('organizations/:organizationId/expenses')
export class ExpenseController {
  constructor(private readonly expenses: ExpenseService) {}

  @Get()
  @ApiOperation({ summary: 'List expenses; people who cannot approve see only their own' })
  list(@Param('organizationId') org: string, @Req() req: Authed, @Query('status') status?: string) {
    return this.expenses.list(org, req.user, { status });
  }

  @Post()
  @ApiOperation({ summary: 'Submit an expense' })
  create(@Param('organizationId') org: string, @Body() dto: CreateExpenseDto, @Req() req: Authed) {
    return this.expenses.create(org, dto, req.user);
  }

  @Post('reimburse')
  @ApiOperation({ summary: 'Record the payment that reimburses approved expenses' })
  reimburse(@Param('organizationId') org: string, @Body() dto: ReimburseDto, @Req() req: Authed) {
    return this.expenses.reimburse(org, dto, req.user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an expense' })
  get(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.expenses.get(org, id, req.user);
  }

  @Get(':id/receipt')
  @ApiOperation({ summary: 'Download the receipt' })
  async receipt(
    @Param('organizationId') org: string,
    @Param('id') id: string,
    @Req() req: Authed,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.expenses.receipt(org, id, req.user);
    res.set({
      'Content-Type': r.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(r.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(r.data);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change an expense that is waiting for approval, or resubmit a rejected one' })
  update(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: UpdateExpenseDto, @Req() req: Authed) {
    return this.expenses.update(org, id, dto, req.user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an expense that is not in the ledger' })
  remove(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.expenses.remove(org, id, req.user);
  }

  @Put(':id/approve')
  @ApiOperation({ summary: 'Approve an expense and post it to the ledger' })
  approve(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.expenses.approve(org, id, req.user);
  }

  @Put(':id/reject')
  @ApiOperation({ summary: 'Reject an expense' })
  reject(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: RejectExpenseDto, @Req() req: Authed) {
    return this.expenses.reject(org, id, dto.reason, req.user);
  }

  @Put(':id/undo-approval')
  @ApiOperation({ summary: 'Reverse the ledger entry and send the expense back for approval' })
  undo(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    return this.expenses.undoApproval(org, id, req.user);
  }
}
