import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Req, SetMetadata, UnauthorizedException, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { ROLES_KEY, RolesGuard, UserRole } from '../auth/guards/roles.guard';
import { Public, SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import { FilingErrorFilter } from '../efile/efile.controller';
import { FilingError } from '../efile/lib/filing-steps';
import { rulesFor } from '../efile/lib/rules';
import { svcAuthorized } from '../svc/svc.service';
import { ReceiptReaderService } from './receipt-reader.service';
import { YearEndService } from './year-end.service';

type Authed = { user: { id: string; email: string; firstName: string; lastName: string; role: string } };

class AcceptedDto {
  @IsString() @MaxLength(600) id: string;
  @IsOptional() @IsString() @MaxLength(64) seal?: string;
  @Allow() value?: unknown;
}

class AcceptDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => AcceptedDto) items: AcceptedDto[];
}

class AutoPostDto {
  @IsBoolean() on: boolean;
}

@ApiTags('year-end review')
@ApiBearerAuth()
@Controller('organizations/:organizationId/year-end')
@UseGuards(SuiteAuthGuard, RolesGuard)
@UseFilters(FilingErrorFilter)
@SetMetadata(ROLES_KEY, [UserRole.ADMIN, UserRole.ACCOUNTANT])
export class YearEndController {
  constructor(private readonly yearEnd: YearEndService) {}

  private year(year: number): number {
    try {
      return rulesFor(year).year;
    } catch (e) {
      throw new FilingError((e as Error).message);
    }
  }

  @Put('auto-post')
  @SetMetadata(ROLES_KEY, [UserRole.ADMIN])
  @ApiOperation({ summary: 'Let Books post the bank lines it is sure of by itself' })
  autoPost(@Param('organizationId') org: string, @Body() dto: AutoPostDto) {
    return this.yearEnd.setAutoPost(org, dto.on);
  }

  @Get(':year')
  @ApiOperation({ summary: 'What Books did, what waits for a person, and each return' })
  review(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.yearEnd.review(org, this.year(year));
  }

  @Post(':year/run')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sort lines, attach sure receipts and prepare the returns now' })
  run(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.yearEnd.run(org, this.year(year));
  }

  @Post(':year/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept suggestions, or answer with something else' })
  accept(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Body() dto: AcceptDto, @Req() req: Authed) {
    const { id, email, firstName, lastName, role } = req.user;
    return this.yearEnd.accept(org, this.year(year), dto.items, { userId: id, email, role, name: `${firstName} ${lastName}`.trim() });
  }
}

@ApiExcludeController()
@Public()
@Controller('svc/receipt-reading')
export class ReceiptReadingController {
  constructor(private readonly reader: ReceiptReaderService) {}

  @Get()
  async job(@Headers('authorization') auth: string | undefined) {
    this.check(auth);
    return { job: await this.reader.job(process.env.BOOKS_BANK_AI_COMPANY || '') };
  }

  @Post()
  @HttpCode(200)
  async answer(@Headers('authorization') auth: string | undefined, @Body() body: { id?: unknown; value?: unknown }) {
    this.check(auth);
    return this.reader.answer(process.env.BOOKS_BANK_AI_COMPANY || '', body);
  }

  private check(auth: string | undefined) {
    if (!svcAuthorized(auth, process.env.BOOKS_BANK_AI_TOKEN || '')) throw new UnauthorizedException();
  }
}
