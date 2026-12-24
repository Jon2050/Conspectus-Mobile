// Applies the transfer rules to a template, where only the name is mandatory.
import { getInvalidAddTransferFields, type AddTransferFieldKey } from './addTransferValidation';
import { getTodayIsoDate, type AddTransferFormFields } from './addTransferFormState';
import type { AddTransferOptionsState } from './transferOptions';

export const getInvalidTransferTemplateFields = (
  fields: AddTransferFormFields,
  options: Pick<AddTransferOptionsState, 'fromAccountOptions' | 'toAccountOptions'>,
): AddTransferFieldKey[] =>
  getInvalidAddTransferFields(
    { ...fields, date: getTodayIsoDate() },
    options.fromAccountOptions,
    options.toAccountOptions,
  ).filter((key) => key === 'name' || (fields[key] !== '' && fields[key] !== null));
