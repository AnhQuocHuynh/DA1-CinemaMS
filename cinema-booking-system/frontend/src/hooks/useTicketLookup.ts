import { useCallback, useState } from 'react';
import { staffService } from '../services/staffService';
import { StaffBookingValidation } from '../types/staff';

export const useTicketLookup = () => {
  const [result, setResult] = useState<StaffBookingValidation | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchTicket = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResult(null);
      setError(null);
      return;
    }

    setIsSearching(true);
    setError(null);
    try {
      const data = await staffService.lookupTicket(trimmed);
      setResult(data);
    } catch (err) {
      console.error('Failed to lookup ticket:', err);
      setResult(null);
      setError('Ticket not found');
    } finally {
      setIsSearching(false);
    }
  }, []);

  const clearResult = useCallback(() => {
    setResult(null);
    setError(null);
  }, []);

  return { result, isSearching, error, searchTicket, clearResult };
};
