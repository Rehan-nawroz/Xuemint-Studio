export type LegalBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] };

export type LegalSection = {
  title: string;
  blocks: LegalBlock[];
};

export type LegalDocument = {
  summary: string;
  sections: LegalSection[];
  contact: string;
};

export type LegalBundle = {
  privacy: LegalDocument;
  terms: LegalDocument;
};

export type LegalKind = 'privacy' | 'terms';
