// The words PDF.js searches for, from the simple_query_string of the search box.
// A quoted phrase stays whole, a word after `-` is left out and the operators + | ( ) ~ and a trailing `*` are dropped.
// `entireWord` is false when the query has a `*`, so a prefix finds longer words as OpenSearch does.
export interface SearchTerms {
  terms: string[];
  entireWord: boolean;
}

const OPERATORS = /[+|()~"]/g;

export function searchTerms(query: string): SearchTerms {
  const terms: string[] = [];
  const quoted = /(-?)"([^"]*)"/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = quoted.exec(query))) {
    addWords(query.slice(cursor, match.index), terms);
    if (!match[1] && match[2].trim()) terms.push(match[2].trim());
    cursor = quoted.lastIndex;
  }
  addWords(query.slice(cursor), terms);
  return { terms, entireWord: !query.includes('*') };
}

function addWords(text: string, terms: string[]) {
  for (const token of text.replace(OPERATORS, ' ').split(/\s+/)) {
    const word = token.replace(/\*+$/, '');
    if (word && !word.startsWith('-')) terms.push(word);
  }
}
