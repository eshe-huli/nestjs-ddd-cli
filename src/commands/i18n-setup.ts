/**
 * Internationalization (i18n) & Localization Engine Generator
 * Generates comprehensive i18n infrastructure
 */

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { platformDir } from '../layout/layout';
import { renderTemplateSync } from '../generation/render';

export interface I18nOptions {
  path?: string;
  defaultLocale?: string;
  supportedLocales?: string[];
}

export async function setupI18n(basePath: string, options: I18nOptions = {}): Promise<void> {
  console.log(chalk.bold.blue('\n🌍 Setting up i18n Infrastructure\n'));

  const sharedPath = platformDir(basePath, 'i18n');
  const localesPath = platformDir(basePath, 'i18n', 'locales');

  for (const dir of [sharedPath, localesPath]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  // Generate i18n module
  const moduleContent = generateI18nModule(options);
  fs.writeFileSync(path.join(sharedPath, 'i18n.module.ts'), moduleContent);
  console.log(chalk.green(`  ✓ Created i18n module`));

  // Generate i18n service
  const serviceContent = generateI18nService();
  fs.writeFileSync(path.join(sharedPath, 'i18n.service.ts'), serviceContent);
  console.log(chalk.green(`  ✓ Created i18n service`));

  // Generate translation loader
  const loaderContent = generateTranslationLoader();
  fs.writeFileSync(path.join(sharedPath, 'translation.loader.ts'), loaderContent);
  console.log(chalk.green(`  ✓ Created translation loader`));

  // Generate locale interceptor
  const interceptorContent = generateLocaleInterceptor();
  fs.writeFileSync(path.join(sharedPath, 'locale.interceptor.ts'), interceptorContent);
  console.log(chalk.green(`  ✓ Created locale interceptor`));

  // Generate i18n decorators
  const decoratorContent = generateI18nDecorators();
  fs.writeFileSync(path.join(sharedPath, 'i18n.decorators.ts'), decoratorContent);
  console.log(chalk.green(`  ✓ Created i18n decorators`));

  // Generate sample locale files
  generateSampleLocales(localesPath, options);

  console.log(chalk.bold.green('\n✅ i18n infrastructure ready!\n'));
}

function generateI18nModule(options: I18nOptions): string {
  const defaultLocale = options.defaultLocale || 'en';
  const supportedLocales = options.supportedLocales || ['en', 'fr', 'es'];

  return renderTemplateSync('platform/i18n/i18n.module.ts.hbs', {
    defaultLocale,
    supportedLocalesJson: JSON.stringify(supportedLocales),
  });
}

function generateI18nService(): string {
  return renderTemplateSync('platform/i18n/i18n.service.ts.hbs');
}

function generateTranslationLoader(): string {
  return renderTemplateSync('platform/i18n/translation.loader.ts.hbs');
}

function generateLocaleInterceptor(): string {
  return renderTemplateSync('platform/i18n/locale.interceptor.ts.hbs');
}

function generateI18nDecorators(): string {
  return renderTemplateSync('platform/i18n/i18n.decorators.ts.hbs');
}

function generateSampleLocales(localesPath: string, options: I18nOptions): void {
  const locales = options.supportedLocales || ['en', 'fr', 'es'];

  const translations: Record<string, Record<string, any>> = {
    en: {
      common: {
        welcome: 'Welcome',
        hello: 'Hello, {{name}}!',
        goodbye: 'Goodbye',
        yes: 'Yes',
        no: 'No',
        save: 'Save',
        cancel: 'Cancel',
        delete: 'Delete',
        edit: 'Edit',
        loading: 'Loading...',
        error: 'An error occurred',
        success: 'Success',
      },
      errors: {
        notFound: 'Resource not found',
        unauthorized: 'Unauthorized access',
        forbidden: 'Access forbidden',
        validation: 'Validation error',
        serverError: 'Internal server error',
      },
      validation: {
        required: '{{field}} is required',
        email: 'Invalid email format',
        minLength: '{{field}} must be at least {{min}} characters',
        maxLength: '{{field}} must not exceed {{max}} characters',
      },
      plurals: {
        items: {
          zero: 'No items',
          one: '1 item',
          other: '{{count}} items',
        },
      },
    },
    fr: {
      common: {
        welcome: 'Bienvenue',
        hello: 'Bonjour, {{name}} !',
        goodbye: 'Au revoir',
        yes: 'Oui',
        no: 'Non',
        save: 'Enregistrer',
        cancel: 'Annuler',
        delete: 'Supprimer',
        edit: 'Modifier',
        loading: 'Chargement...',
        error: 'Une erreur est survenue',
        success: 'Succès',
      },
      errors: {
        notFound: 'Ressource non trouvée',
        unauthorized: 'Accès non autorisé',
        forbidden: 'Accès interdit',
        validation: 'Erreur de validation',
        serverError: 'Erreur interne du serveur',
      },
      validation: {
        required: '{{field}} est requis',
        email: 'Format email invalide',
        minLength: '{{field}} doit contenir au moins {{min}} caractères',
        maxLength: '{{field}} ne doit pas dépasser {{max}} caractères',
      },
      plurals: {
        items: {
          zero: 'Aucun élément',
          one: '1 élément',
          other: '{{count}} éléments',
        },
      },
    },
    es: {
      common: {
        welcome: 'Bienvenido',
        hello: '¡Hola, {{name}}!',
        goodbye: 'Adiós',
        yes: 'Sí',
        no: 'No',
        save: 'Guardar',
        cancel: 'Cancelar',
        delete: 'Eliminar',
        edit: 'Editar',
        loading: 'Cargando...',
        error: 'Se produjo un error',
        success: 'Éxito',
      },
      errors: {
        notFound: 'Recurso no encontrado',
        unauthorized: 'Acceso no autorizado',
        forbidden: 'Acceso prohibido',
        validation: 'Error de validación',
        serverError: 'Error interno del servidor',
      },
      validation: {
        required: '{{field}} es requerido',
        email: 'Formato de email inválido',
        minLength: '{{field}} debe tener al menos {{min}} caracteres',
        maxLength: '{{field}} no debe exceder {{max}} caracteres',
      },
      plurals: {
        items: {
          zero: 'Ningún elemento',
          one: '1 elemento',
          other: '{{count}} elementos',
        },
      },
    },
  };

  for (const locale of locales) {
    const localeDir = path.join(localesPath, locale);
    if (!fs.existsSync(localeDir)) {
      fs.mkdirSync(localeDir, { recursive: true });
    }

    const trans = translations[locale] || translations.en;

    for (const [namespace, content] of Object.entries(trans)) {
      fs.writeFileSync(path.join(localeDir, `${namespace}.json`), JSON.stringify(content, null, 2));
    }

    console.log(chalk.green(`  ✓ Created locale files for: ${locale}`));
  }
}
