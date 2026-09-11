import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProvider, LeadExtraction, validateExtraction } from './ai.provider';

const SYSTEM_PROMPT = `You assist a car-rental company's CRM. Extract structured lead info from the conversation.
Respond with ONLY valid JSON matching this schema:
{"intent": "booking_inquiry|follow_up|complaint|other", "confidence": 0.0-1.0,
 "trip": {"pickup": "string?", "drop": "string?", "passengers": 0, "travelDate": "string?"},
 "summary": "one line", "suggestedResponse": "short sales reply", "leadScore": 0-100}
Never authorize refunds, prices, permissions, or financial changes. You only extract and suggest.`;

/** DeepSeek-backed provider. Failures throw; callers degrade gracefully. */
@Injectable()
export class DeepSeekProvider implements AiProvider {
  readonly name = 'deepseek';
  private readonly logger = new Logger(DeepSeekProvider.name);

  constructor(private config: ConfigService) {}

  private get apiKey(): string {
    return this.config.get<string>('DEEPSEEK_API_KEY') ?? process.env.DEEPSEEK_API_KEY ?? '';
  }
  private get model(): string {
    return (
      this.config.get<string>('DEEPSEEK_MODEL') ??
      process.env.DEEPSEEK_MODEL ??
      'deepseek-chat'
    );
  }

  get configured(): boolean {
    return !!this.apiKey;
  }

  private async chat(messages: { role: string; content: string }[]): Promise<string> {
    if (!this.configured) throw new Error('DEEPSEEK_API_KEY not configured');
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, messages, response_format: { type: 'json_object' } }),
    });
    if (!res.ok) throw new Error(`DeepSeek error ${res.status}`);
    const json: any = await res.json();
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty AI response');
    return content;
  }

  private parse(content: string): any {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('No JSON in AI response');
    return JSON.parse(content.slice(start, end + 1));
  }

  async extractLead(conversation: string): Promise<LeadExtraction> {
    const content = await this.chat([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: conversation },
    ]);
    return validateExtraction(this.parse(content));
  }

  async summarize(text: string): Promise<string> {
    const content = await this.chat([
      { role: 'system', content: 'Summarize this customer conversation in one line. Reply with JSON: {"summary":"..."}.' },
      { role: 'user', content: text },
    ]);
    const parsed = this.parse(content);
    return String(parsed.summary ?? '');
  }

  async suggestReply(context: string): Promise<string> {
    const content = await this.chat([
      { role: 'system', content: 'Suggest a short professional sales reply for this car-rental inquiry. Reply with JSON: {"reply":"..."}.' },
      { role: 'user', content: context },
    ]);
    const parsed = this.parse(content);
    return String(parsed.reply ?? '');
  }
}
