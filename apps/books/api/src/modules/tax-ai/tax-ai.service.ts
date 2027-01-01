import { Injectable, Logger, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { chat, loadAiConfig } from '@synergy/ai';
import { PrismaService } from '../../prisma/prisma.service';
import { matchRules } from '../tax-library/match-rules';
import { TaxLibraryClient, type TaxHit } from '../tax-library/tax-library.client';
import { LIBRARY_SYSTEM, libraryPrompt, settle } from './library-answer';

// Bring your own model: the suite-wide AI_* settings, overridable with BOOKS_AI_*.
const AI = { prefix: 'BOOKS_' };

type Section = { sectionNumber: string; sectionTitle: string | null; content: string };

/**
 * Live tax intelligence: retrieves the most relevant Internal Revenue Code
 * sections from the KB (full-text) and has the configured AI model reason over them — grounded,
 * with § citations — for deductibility / write-off questions.
 */
@Injectable()
export class TaxAiService {
  private readonly logger = new Logger(TaxAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly library: TaxLibraryClient,
  ) {}

  /** Full-text retrieve top-K IRC sections for a query. */
  async retrieve(query: string, topK = 6): Promise<Section[]> {
    const q = (query || '').trim();
    if (!q) return [];
    return this.prisma.$queryRawUnsafe<Section[]>(
      `SELECT "sectionNumber", "sectionTitle", content
       FROM "TaxSection"
       WHERE "documentId" = 'ircdoc_t26'
         AND to_tsvector('english', coalesce("sectionTitle",'') || ' ' || content) @@ plainto_tsquery('english', $1)
       ORDER BY ts_rank(to_tsvector('english', coalesce("sectionTitle",'') || ' ' || content), plainto_tsquery('english', $1)) DESC
       LIMIT $2`,
      q,
      topK,
    );
  }

  private async callModel(system: string, user: string, maxTokens = 1200): Promise<string> {
    const config = await loadAiConfig(AI).catch(() => null);
    if (!config) throw new ServiceUnavailableException('Tax AI is off: no AI model is configured.');
    try {
      return await chat({ system, prompt: user, maxTokens, config });
    } catch (e) {
      const msg = (e as Error).message;
      this.logger.error(`AI call failed: ${msg}`);
      // Surface credit/config problems as a clean 503 the UI can show.
      throw new ServiceUnavailableException(`Tax AI unavailable: ${msg}`);
    }
  }

  private context(sections: Section[]): string {
    return sections
      .map((s) => `26 U.S.C. § ${s.sectionNumber} — ${s.sectionTitle || ''}\n${s.content.slice(0, 6000)}`)
      .join('\n\n---\n\n');
  }

  private readonly SYSTEM =
    'You are a meticulous U.S. tax advisor for a small business. Answer ONLY from the Internal Revenue Code ' +
    'sections provided. Cite the specific § you rely on (e.g. "§162(a)"). Be precise and practical about ' +
    'deductibility, limits, and substantiation. If the provided sections do not settle the question, say what ' +
    'is uncertain and which section or guidance would resolve it. Never invent code sections or dollar figures. ' +
    'Keep it concise and actionable. This is general information, not formal tax advice.';

  private async fromLibrary(search: string, task: string, cites: string[] = []) {
    let hits: TaxHit[];
    try {
      hits = await this.library.find(search, cites);
    } catch (e) {
      this.logger.warn(`Tax library search failed: ${(e as Error).message}`);
      throw new ServiceUnavailableException('The tax library can\'t be reached right now. Try again in a few minutes.');
    }
    if (hits.length === 0) return { answer: 'I found nothing in the tax library that answers this. Try other words, or ask your accountant.', citations: [] };
    return settle(await this.callModel(LIBRARY_SYSTEM, libraryPrompt(task, hits), 3000), hits);
  }

  /** Free-form tax question grounded in the IRC. */
  async ask(question: string) {
    if (!question?.trim()) throw new BadRequestException('Ask a question.');
    if (this.library.on) return this.fromLibrary(question, `Question: ${question}`);
    const sections = await this.retrieve(question);
    const answer = await this.callModel(
      this.SYSTEM,
      `Question: ${question}\n\nRelevant Internal Revenue Code sections:\n\n${this.context(sections)}`,
    );
    return { answer, citations: sections.map((s) => ({ section: s.sectionNumber, title: s.sectionTitle })) };
  }

  /** Deductibility analysis for a specific expense/transaction. */
  async analyze(description: string, amount?: number, category?: string) {
    if (!description?.trim()) throw new BadRequestException('Provide an expense description.');
    const query = [description, category].filter(Boolean).join(' ');
    if (this.library.on) {
      const keys = matchRules({ name: category || description, accountType: 'EXPENSE' });
      const rules = (await this.library.rules()).value?.rules.filter((r) => keys.includes(r.key)) ?? [];
      return this.fromLibrary(
        query,
        `Is this business expense deductible on the company's federal return? Say under which section, what limit applies and what proof to keep.\n` +
          `Expense: ${description}${category ? `\nBooked category: ${category}` : ''}`,
        rules.flatMap((r) => r.authorities.map((a) => a.cite)).slice(0, 4),
      );
    }
    const sections = await this.retrieve(query);
    const user =
      `Analyze this business expense for federal income-tax deductibility.\n` +
      `Expense: ${description}\n` +
      (amount != null ? `Amount: $${amount}\n` : '') +
      (category ? `Booked category: ${category}\n` : '') +
      `\nTell me: (1) is it deductible and under which § ; (2) any limit/percentage or special rule (e.g. §274 meals 50%, §280F luxury auto, §179/§168 depreciation) ; (3) substantiation needed. Be specific.\n\n` +
      `Relevant Internal Revenue Code sections:\n\n${this.context(sections)}`;
    const answer = await this.callModel(this.SYSTEM, user);
    return { answer, citations: sections.map((s) => ({ section: s.sectionNumber, title: s.sectionTitle })) };
  }

  /** Corpus status for the UI. */
  async status() {
    const rows = await this.prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT count(*)::bigint as count FROM "TaxSection" WHERE "documentId" = 'ircdoc_t26'`,
    );
    const config = await loadAiConfig(AI).catch(() => null);
    const base = { ircSections: Number(rows?.[0]?.count ?? 0), model: config?.model ?? null, configured: !!config };
    return { ...base, library: this.library.on };
  }
}
