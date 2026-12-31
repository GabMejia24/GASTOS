import { createContext, useContext } from 'react';

/** Where the mail script sends what it reads, in the project this app was built for. */
export const ingestAddress = (projectUrl: string) => `${projectUrl.replace(/\/+$/, '')}/functions/v1/finance-ingest`;

export const IngestAddress = createContext('');

export const useIngestAddress = () => useContext(IngestAddress);
