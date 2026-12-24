/** `nspell` 2.1.5 no trae tipos: solo lo que se usa. */
declare module "nspell" {
  export default function nspell(
    affixes: string,
    words: string,
  ): { correct(word: string): boolean };
}
