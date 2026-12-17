import { expect, it } from 'bun:test';
import { searchTerms } from './terms';

it('takes the words of the search, searching whole words', () => {
  expect(searchTerms('harbour survey')).toEqual({
    terms: ['harbour', 'survey'],
    entireWord: true,
  });
});

it('keeps a quoted phrase whole beside the other words', () => {
  expect(searchTerms('"harbour survey" wind')).toEqual({
    terms: ['harbour survey', 'wind'],
    entireWord: true,
  });
});

it('leaves out a word, or a phrase, after -', () => {
  expect(searchTerms('harbour -draft -"old survey" wind')).toEqual({
    terms: ['harbour', 'wind'],
    entireWord: true,
  });
});

it('drops the operators + | ( ) ~', () => {
  expect(searchTerms('+harbour | (survey) ~wind')).toEqual({
    terms: ['harbour', 'survey', 'wind'],
    entireWord: true,
  });
});

it('drops the final * from a prefix, which then finds longer words', () => {
  expect(searchTerms('harb*')).toEqual({ terms: ['harb'], entireWord: false });
  expect(searchTerms('"harbour survey"*')).toEqual({
    terms: ['harbour survey'],
    entireWord: false,
  });
});

it('keeps a hyphen inside a word and finds no word in an empty search', () => {
  expect(searchTerms('state-of-the-art -draft |')).toEqual({
    terms: ['state-of-the-art'],
    entireWord: true,
  });
  expect(searchTerms(' | ')).toEqual({ terms: [], entireWord: true });
});

it('does not let a wildcard in an excluded word change the other terms', () => {
  expect(searchTerms('wind -draft*')).toEqual({
    terms: ['wind'],
    entireWord: true,
  });
});
