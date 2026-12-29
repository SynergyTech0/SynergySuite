import {
  Controller,
  Get,
  Delete,
  Post,
  Put,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery, ApiParam } from '@nestjs/swagger';
import { BankTransactionService } from './bank-transaction.service';
import { BankAutoCategorizeService } from './bank-autocat.service';
import {
  CreateBankTransactionDto,
  CategorizeTransactionDto,
  MatchTransactionDto,
  TransactionStatus,
  ImportStatementDto,
  AutoCategorizeDto,
  ConfirmLinesDto,
  UndoLinesDto,
  GroupSettingDto,
  HomeOfficeDto,
  AddHomeBillDto,
} from './dto/banking.dto';

@ApiTags('bank-transactions')
@ApiBearerAuth()
@Controller('organizations/:organizationId/bank-transactions')
export class BankTransactionController {
  constructor(
    private readonly bankTransactionService: BankTransactionService,
    private readonly autoCategorizer: BankAutoCategorizeService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a bank transaction' })
  @ApiParam({ name: 'organizationId', description: 'Organization ID' })
  async create(
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateBankTransactionDto,
  ) {
    return this.bankTransactionService.create(organizationId, dto);
  }

  @Post('import')
  @ApiOperation({ summary: 'Import a bank or card statement; rows already imported are skipped' })
  @ApiParam({ name: 'organizationId', description: 'Organization ID' })
  async importStatement(
    @Param('organizationId') organizationId: string,
    @Body() dto: ImportStatementDto,
  ) {
    const result = await this.bankTransactionService.importStatement(organizationId, dto);
    if (result.imported) void this.autoCategorizer.runQuietly(organizationId);
    return result;
  }

  @Post('auto-categorize')
  @ApiOperation({ summary: 'Suggest a category for each line in review; nothing posts until a person adds it' })
  async autoCategorize(@Param('organizationId') organizationId: string, @Body() dto: AutoCategorizeDto) {
    return this.autoCategorizer.run(organizationId, dto.useAi);
  }

  @Post('confirm')
  @ApiOperation({ summary: 'Add several reviewed lines to the ledger under the accounts given' })
  async confirm(@Param('organizationId') organizationId: string, @Body() dto: ConfirmLinesDto) {
    const result = await this.bankTransactionService.confirm(organizationId, dto.lines);
    await this.learn(organizationId, dto.lines.map((l) => l.id));
    return result;
  }

  private async learn(organizationId: string, ids: string[]) {
    await this.autoCategorizer.relearn(organizationId, await this.bankTransactionService.vendorKeys(organizationId, ids));
  }

  @Post('undo')
  @ApiOperation({ summary: 'Take added lines back to review and void the entries they made' })
  async undo(@Param('organizationId') organizationId: string, @Body() dto: UndoLinesDto) {
    const result = await this.bankTransactionService.undo(organizationId, dto.ids);
    if (result.undone) await this.autoCategorizer.run(organizationId);
    return result;
  }

  @Get('groups')
  @ApiOperation({ summary: 'Lines in review that look like the ones a person has already given one account' })
  async groups(@Param('organizationId') organizationId: string) {
    return this.autoCategorizer.groups(organizationId, await this.bankTransactionService.inLedger(organizationId));
  }

  @Put('groups/after')
  @ApiOperation({ summary: 'Set how many matching choices it takes before similar lines are grouped' })
  async setGroupAfter(@Param('organizationId') organizationId: string, @Body() dto: GroupSettingDto) {
    return this.autoCategorizer.setGroupAfter(organizationId, dto.after);
  }

  @Get('home-office')
  @ApiOperation({ summary: 'The home office share and the home bills it is suggested for' })
  async homeOffice(@Param('organizationId') organizationId: string) {
    return this.autoCategorizer.homeOffice(organizationId);
  }

  @Put('home-office')
  @ApiOperation({ summary: 'Set the home office share; lines already in the ledger do not change' })
  async setHomeOffice(@Param('organizationId') organizationId: string, @Body() dto: HomeOfficeDto) {
    return this.autoCategorizer.setHomeOffice(organizationId, dto);
  }

  @Delete('home-office')
  @ApiOperation({ summary: 'Stop suggesting the home office share' })
  async clearHomeOffice(@Param('organizationId') organizationId: string) {
    return this.autoCategorizer.setHomeOffice(organizationId, null);
  }

  @Post('home-office/bills')
  @ApiOperation({ summary: 'Suggest the home office share for every bill from the vendor on this line' })
  async addHomeBill(@Param('organizationId') organizationId: string, @Body() dto: AddHomeBillDto) {
    return this.autoCategorizer.addHomeBill(organizationId, dto.lineId, dto.accountId);
  }

  @Get('match-suggestions')
  @ApiOperation({ summary: 'For lines in review, the ledger entry each one most likely belongs to' })
  async matchSuggestions(@Param('organizationId') organizationId: string) {
    return this.bankTransactionService.matchSuggestions(organizationId);
  }

  @Get()
  @ApiOperation({ summary: 'List bank transactions' })
  @ApiParam({ name: 'organizationId', description: 'Organization ID' })
  @ApiQuery({ name: 'bankAccountId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: TransactionStatus })
  @ApiQuery({ name: 'startDate', required: false, type: Date })
  @ApiQuery({ name: 'endDate', required: false, type: Date })
  @ApiQuery({ name: 'uncategorized', required: false, type: Boolean })
  @ApiQuery({ name: 'skip', required: false, type: Number })
  @ApiQuery({ name: 'take', required: false, type: Number })
  async findAll(
    @Param('organizationId') organizationId: string,
    @Query('bankAccountId') bankAccountId?: string,
    @Query('status') status?: TransactionStatus,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('uncategorized') uncategorized?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
  ) {
    return this.bankTransactionService.findAll(organizationId, {
      bankAccountId,
      status,
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
      uncategorized: uncategorized === 'true',
      skip: skip ? parseInt(skip, 10) : undefined,
      take: take ? parseInt(take, 10) : undefined,
    });
  }

  @Get('uncategorized-count')
  @ApiOperation({ summary: 'Get count of uncategorized transactions' })
  @ApiQuery({ name: 'bankAccountId', required: false })
  async getUncategorizedCount(
    @Param('organizationId') organizationId: string,
    @Query('bankAccountId') bankAccountId?: string,
  ) {
    const count = await this.bankTransactionService.getUncategorizedCount(
      organizationId,
      bankAccountId,
    );
    return { count };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get transaction by ID' })
  async findById(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.bankTransactionService.findById(organizationId, id);
  }

  @Get(':id/matches')
  @ApiOperation({ summary: 'Find potential journal matches' })
  async findMatches(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    return this.bankTransactionService.findPotentialMatches(organizationId, id);
  }

  @Post(':id/categorize')
  @ApiOperation({ summary: 'Categorize a transaction' })
  async categorize(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body() dto: CategorizeTransactionDto,
  ) {
    const line = await this.bankTransactionService.categorize(organizationId, id, dto);
    await this.learn(organizationId, [id]);
    return line;
  }

  @Post(':id/match')
  @ApiOperation({ summary: 'Match to existing journal entry' })
  async match(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body() dto: MatchTransactionDto,
  ) {
    return this.bankTransactionService.matchToJournal(
      organizationId,
      id,
      dto.journalEntryId,
    );
  }

  @Post(':id/exclude')
  @ApiOperation({ summary: 'Exclude transaction from accounting' })
  async exclude(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
  ) {
    const line = await this.bankTransactionService.exclude(organizationId, id);
    await this.learn(organizationId, [id]);
    return line;
  }
}
