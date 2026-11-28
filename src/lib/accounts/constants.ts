import type {TrueDcId} from '@types';

export const CURRENT_ACCOUNT_QUERY_PARAM = 'account';

// * o fork Nexo opera várias contas de venda no mesmo navegador: o teto do
// * cliente sobe para 20 slots (uma sessão MTProto por conta, independentes)
export const MAX_ACCOUNTS_FREE = 20;
export const MAX_ACCOUNTS_PREMIUM = 20;
export const MAX_ACCOUNTS = MAX_ACCOUNTS_PREMIUM;

export const DC_IDS: TrueDcId[] = [1, 2, 3, 4, 5];
