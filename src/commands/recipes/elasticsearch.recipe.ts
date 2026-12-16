import * as path from 'path';
import chalk from 'chalk';
import { ensureDir, writeFileOnce } from '../../utils/file.utils';
import { platformRoot } from '../../layout/layout';
import { renderTemplateSync } from '../../generation/render';

export async function applyElasticsearchRecipe(basePath: string) {
  const platformFolder = platformRoot(basePath);
  const searchPath = path.join(platformFolder, 'search');

  await ensureDir(searchPath);
  await ensureDir(path.join(searchPath, 'decorators'));

  // Search types
  const searchTypesContent = renderTemplateSync('recipes/elasticsearch/search.types.ts.hbs');
  await writeFileOnce(path.join(searchPath, 'search.types.ts'), searchTypesContent);

  // Elasticsearch Service
  const esServiceContent = renderTemplateSync('recipes/elasticsearch/elasticsearch.service.ts.hbs');
  await writeFileOnce(path.join(searchPath, 'elasticsearch.service.ts'), esServiceContent);

  // Searchable decorator
  const searchableDecoratorContent = renderTemplateSync(
    'recipes/elasticsearch/decorators/searchable.decorator.ts.hbs',
  );
  await writeFileOnce(
    path.join(searchPath, 'decorators/searchable.decorator.ts'),
    searchableDecoratorContent,
  );

  // Search repository base
  const searchRepoContent = renderTemplateSync(
    'recipes/elasticsearch/searchable.repository.ts.hbs',
  );
  await writeFileOnce(path.join(searchPath, 'searchable.repository.ts'), searchRepoContent);

  // Search module
  const moduleContent = renderTemplateSync('recipes/elasticsearch/search.module.ts.hbs');
  await writeFileOnce(path.join(searchPath, 'search.module.ts'), moduleContent);

  // Index exports
  await writeFileOnce(
    path.join(searchPath, 'index.ts'),
    renderTemplateSync('recipes/elasticsearch/index.ts.hbs'),
  );

  await writeFileOnce(
    path.join(searchPath, 'decorators/index.ts'),
    `export * from "./searchable.decorator";
`,
  );

  console.log(
    chalk.gray(
      '  Import SearchModule.forRoot() and set ELASTICSEARCH_URL (and ELASTICSEARCH_API_KEY). Extend\n' +
        '  SearchableRepository per index; pass the tenant as query.scope from the execution context.',
    ),
  );
}
