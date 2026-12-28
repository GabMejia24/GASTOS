import { useRead } from '@/finance/useRead';

export const useMailStatus = () => useRead('mail-status', (api) => api.mailStatus(), { keep: true });
