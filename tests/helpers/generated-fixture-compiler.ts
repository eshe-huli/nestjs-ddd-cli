import * as fs from 'fs-extra';
import * as path from 'path';
import ts from 'typescript';
import { pathAliases } from '../../src/layout/layout';
import { loadConfigSync, resetConfigCache } from '../../src/utils/config.utils';

/**
 * The parts of the packages a generated service installs, but this repository
 * does not, that generated code uses. Typed closely enough that the check
 * proves the generated files agree with each other and with these APIs.
 */
const UNINSTALLED_PACKAGE_TYPES = `
declare module "typeorm" {
  export interface FindOperator<T> { readonly value?: T }
  export type FindOptionsWhere<T> = { [P in keyof T]?: T[P] | FindOperator<T[P]> };
  export interface SelectQueryBuilder<T> {
    where(condition: string, parameters?: Record<string, unknown>): SelectQueryBuilder<T>;
    andWhere(condition: string, parameters?: Record<string, unknown>): SelectQueryBuilder<T>;
    orderBy(sort: string, order?: "ASC" | "DESC"): SelectQueryBuilder<T>;
    addOrderBy(sort: string, order?: "ASC" | "DESC"): SelectQueryBuilder<T>;
    skip(count: number): SelectQueryBuilder<T>;
    take(count: number): SelectQueryBuilder<T>;
    getManyAndCount(): Promise<[T[], number]>;
    getMany(): Promise<T[]>;
  }
  export interface Repository<T> {
    findOneBy(where: FindOptionsWhere<T> | FindOptionsWhere<T>[]): Promise<T | null>;
    findOne(options: {
      where: FindOptionsWhere<T> | FindOptionsWhere<T>[];
      lock?: { mode: "pessimistic_read" | "pessimistic_write" };
    }): Promise<T | null>;
    save(entity: T): Promise<T>;
    insert(entity: T): Promise<unknown>;
    delete(criteria: FindOptionsWhere<T>): Promise<unknown>;
    createQueryBuilder(alias: string): SelectQueryBuilder<T>;
  }
  export interface EntityManager {
    getRepository<T>(target: new () => T): Repository<T>;
    query<T = any>(sql: string, parameters?: unknown[]): Promise<T>;
    findOneByOrFail<T>(target: new () => T, where: Partial<T>): Promise<T>;
  }
  export class DataSource {
    constructor(options: { type: "postgres"; url: string; entities: string[]; migrations: string[] });
    readonly manager: EntityManager;
    transaction<T>(run: (manager: EntityManager) => Promise<T>): Promise<T>;
    query<T = any>(sql: string, parameters?: unknown[]): Promise<T>;
  }
  export interface QueryRunner {
    query(sql: string, parameters?: unknown[]): Promise<unknown>;
  }
  export interface MigrationInterface {
    up(queryRunner: QueryRunner): Promise<void>;
    down(queryRunner: QueryRunner): Promise<void>;
  }
  export function IsNull(): FindOperator<never>;
  export function Entity(nameOrOptions?: string | { name: string }): ClassDecorator;
  export function Column(options?: Record<string, unknown>): PropertyDecorator;
  export function PrimaryColumn(options?: Record<string, unknown>): PropertyDecorator;
  export function Index(name: string, columns: string[], options?: { unique?: boolean; where?: string }): ClassDecorator;
  export function Check(name: string, expression: string): ClassDecorator;
}
declare module "@nestjs/typeorm" {
  import type { DynamicModule } from "@nestjs/common";
  export class TypeOrmModule {
    static forFeature(entities: readonly unknown[]): DynamicModule;
    static forRootAsync(options: Record<string, unknown>): DynamicModule;
  }
}
declare module "class-validator" {
  export interface ValidationError {
    property: string;
    constraints?: Record<string, string>;
    children?: ValidationError[];
  }
  export function validateSync(object: object, options?: Record<string, unknown>): ValidationError[];
  type Rule = (...args: any[]) => PropertyDecorator;
  export const IsArray: Rule, IsBoolean: Rule, IsDecimal: Rule, IsEmail: Rule, IsIn: Rule,
    IsInt: Rule, IsISO8601: Rule, IsNotEmpty: Rule, IsNumber: Rule, IsObject: Rule,
    IsOptional: Rule, IsString: Rule, IsUUID: Rule, Matches: Rule, Max: Rule, MaxLength: Rule,
    Min: Rule, ValidateNested: Rule;
  export function ValidateIf(condition: (object: any, value: unknown) => boolean): PropertyDecorator;
}
declare module "class-transformer" {
  export function Type(type: () => unknown): PropertyDecorator;
  export function Transform(transform: (params: { value: unknown }) => unknown): PropertyDecorator;
  export function plainToInstance<T>(cls: new () => T, plain: unknown, options?: Record<string, unknown>): T;
}
declare module "@nestjs/swagger" {
  type Doc = (options?: Record<string, unknown>) => MethodDecorator & ClassDecorator & PropertyDecorator;
  export const ApiProperty: Doc, ApiPropertyOptional: Doc, ApiOkResponse: Doc,
    ApiCreatedResponse: Doc, ApiNoContentResponse: Doc, ApiHeader: Doc, ApiUnprocessableEntityResponse: Doc;
  export function ApiTags(...tags: string[]): ClassDecorator & MethodDecorator;
  export function ApiExcludeController(): ClassDecorator;
  export interface OpenAPIObject { openapi: string; paths: Record<string, unknown> }
  export class DocumentBuilder {
    setTitle(title: string): this;
    setVersion(version: string): this;
    build(): Omit<OpenAPIObject, "paths">;
  }
  export class SwaggerModule {
    static createDocument(app: unknown, config: Omit<OpenAPIObject, "paths">): OpenAPIObject;
    static setup(path: string, app: unknown, document: OpenAPIObject): void;
  }
}
declare module "express" {
  export interface Request {
    readonly method: string;
    readonly path: string;
    readonly originalUrl: string;
    readonly body: unknown;
    readonly headers: Record<string, string | string[] | undefined>;
    header(name: string): string | undefined;
  }
  export interface Response {
    statusCode: number;
    setHeader(name: string, value: string): void;
    once(event: "finish", listener: () => void): Response;
    status(code: number): Response;
    json(body: unknown): void;
  }
  export type NextFunction = (error?: unknown) => void;
}
declare module "uuid" {
  export function v7(): string;
}
`;

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
    }),
  );
  return nested.flat();
}

/** Type-check a generated project's src/ with strict compiler options. */
export async function compileGeneratedProject(projectPath: string): Promise<string[]> {
  resetConfigCache();
  const config = loadConfigSync(projectPath);
  resetConfigCache();
  const stubs = path.join(projectPath, 'uninstalled-packages.d.ts');
  await fs.writeFile(stubs, UNINSTALLED_PACKAGE_TYPES);
  const program = ts.createProgram([...(await sourceFiles(path.join(projectPath, 'src'))), stubs], {
    baseUrl: projectPath,
    paths: pathAliases(config),
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts'],
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
    esModuleInterop: true,
    skipLibCheck: true,
    strict: true,
    noImplicitOverride: true,
    noPropertyAccessFromIndexSignature: true,
    noUncheckedIndexedAccess: true,
    noUnusedLocals: true,
    noEmit: true,
    types: ['node'],
  });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    if (!diagnostic.file || diagnostic.start === undefined) return message;
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return `${path.relative(projectPath, diagnostic.file.fileName)}:${line + 1} ${message}`;
  });
}
