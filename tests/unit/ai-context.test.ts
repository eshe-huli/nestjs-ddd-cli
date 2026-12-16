import { describe, expect, it } from '@jest/globals';
import * as path from 'path';
import { compileTemplate, prepareTemplateData, readTemplate } from '../../src/utils/file.utils';

describe('Generated AI context', () => {
  it('documents the same folders and names that the 4.0 generators emit', async () => {
    const template = await readTemplate(
      path.join(__dirname, '../../src/templates/ai-context/conventions.md.hbs'),
    );
    const output = compileTemplate(template, prepareTemplateData('Invoice', 'invoices'));

    expect(output).toContain('`domain/aggregates/` | `payment.aggregate.ts` | `PaymentAggregate`');
    expect(output).toContain('`transport/http/dto/{requests,responses}/`');
    expect(output).toContain('| EFFECT |');
    expect(output).not.toContain('application/domain/entities');
    expect(output).not.toContain('first_name');
  });
});
