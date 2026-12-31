import { useEffect, useState } from 'react';
import { adminService } from '../services/adminService';
import { showtimeService } from '../services/showtimeService';
import { ShowtimeResponse } from '../types/showtime';

export const useAdminShowtimes = () => {
  const [showtimes, setShowtimes] = useState<ShowtimeResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const loadShowtimes = async () => {
      try {
        const theaters = await adminService.getTheaters();
        const roomIds = theaters.flatMap((t) => t.rooms.map((r) => Number(r.id))).filter((id) => !Number.isNaN(id));
        const byRoom = await Promise.all(roomIds.map((roomId) => showtimeService.getShowtimesByRoom(roomId)));
        const merged = byRoom.flat().sort(
          (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
        );
        setShowtimes(merged);
      } catch (error) {
        console.error('Failed to load showtime schedules:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadShowtimes();
  }, []);

  return { showtimes, isLoading };
};
