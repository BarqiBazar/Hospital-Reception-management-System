import { useState } from 'react';
import { ledgerApi } from '../api/ledgerApi';

/**
 * Hook for the per-employee cash ledger — balances, entry history, and recording settlements.
 */
export const useLedger = () => {
  const [isSaving, setIsSaving] = useState(false);

  const getSummary = async () => {
    try {
      return await ledgerApi.getSummary();
    } catch (e) {
      console.log(e);
      return { summary: [], totalOutstanding: 0 };
    }
  };

  const getLedger = async (params) => {
    try {
      return await ledgerApi.getLedger(params);
    } catch (e) {
      console.log(e);
      return { entries: [], summary: [], balance: 0, staffId: null };
    }
  };

  const getStatement = async (params) => {
    try {
      return await ledgerApi.getStatement(params);
    } catch (e) {
      console.log(e);
      return { window: {}, rows: [], totals: { collected: 0, handedOver: 0, variance: 0, outstanding: 0 }, staffId: null };
    }
  };

  const getDaybook = async (params) => {
    try {
      return await ledgerApi.getDaybook(params);
    } catch (e) {
      console.log(e);
      return { staffId: null, staffName: "", window: {}, opening: 0, closing: 0, rows: [] };
    }
  };

  const getHandovers = async (date) => ledgerApi.getHandovers(date);

  const postEntry = async (payload) => {
    try {
      setIsSaving(true);
      return await ledgerApi.postEntry(payload);
    } finally {
      setIsSaving(false);
    }
  };

  const deleteEntry = async (id) => {
    setIsSaving(true);
    try {
      return await ledgerApi.deleteEntry(id);
    } finally {
      setIsSaving(false);
    }
  };

  return { getSummary, getLedger, getStatement, getDaybook, getHandovers, postEntry, deleteEntry, isSaving };
};
