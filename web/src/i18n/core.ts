import { useCallback } from 'react'
import { persistentStore, useStore } from '@/lib/store'

export const LANGUAGES = ['en', 'id'] as const
export type Language = (typeof LANGUAGES)[number]

/** A text that exists in both languages. Registries store these so that titles follow the language switch. */
export interface TextRef {
  readonly en: string
  readonly id: string
}

export type Messages = Readonly<Record<string, string>>
export type Values = Readonly<Record<string, string | number>>

export interface Dictionary<Key extends string = string> {
  readonly en: Readonly<Record<Key, string>>
  readonly id: Readonly<Record<Key, string>>
  /** Both languages of one message, for registries outside React. */
  ref(key: Key): TextRef
}

/**
 * Pairs the English source with its Indonesian translation. The compiler rejects a missing or an extra key.
 * Placeholders are written {name}. Plurals are written {count|item|items} and print the word only.
 */
export function dictionary<const En extends Messages>(en: En, id: { readonly [Key in keyof En]: string }): Dictionary<keyof En & string> {
  return { en, id, ref: (key) => ({ en: en[key]!, id: id[key] }) }
}

const PLACEHOLDER = /\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g

export function fill(template: string, values?: Values): string {
  if (!values) return template
  return template.replace(PLACEHOLDER, (whole, name: string, one?: string, other?: string) => {
    const value = values[name]
    if (value === undefined) return whole
    if (one === undefined || other === undefined) return String(value)
    return Number(value) === 1 ? one : other
  })
}

export function translate<Key extends string>(source: Dictionary<Key>, language: Language, key: Key, values?: Values): string {
  return fill(source[language][key], values)
}

const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language)

/** A first visit starts in the language of the browser. English is for every other language. */
const preferred = navigator.languages.map((tag) => tag.split('-')[0]).find(isLanguage) ?? 'en'

export const languageStore = persistentStore<Language>({ key: 'nexus400.language', version: 1, area: 'local', accepts: isLanguage }, preferred)

export function applyLanguage(language: Language): void {
  document.documentElement.lang = language
}

export const useLanguage = (): Language => useStore(languageStore)

export type Translate<Key extends string> = (key: Key, values?: Values) => string

export function useT<Key extends string>(source: Dictionary<Key>): Translate<Key> {
  const language = useLanguage()
  return useCallback((key, values) => translate(source, language, key, values), [source, language])
}

/** Resolves a TextRef in the current language. */
export function useText(): (text: TextRef) => string {
  const language = useLanguage()
  return useCallback((text) => text[language], [language])
}
