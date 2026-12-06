package com.uit.cinema.catalog.service;

import com.uit.cinema.catalog.dto.request.EventRequest;
import com.uit.cinema.catalog.dto.request.EventUpdateRequest;
import com.uit.cinema.catalog.dto.response.EventResponse;

import java.util.List;

public interface EventService {
    List<EventResponse> getUpcomingEvents();
    List<EventResponse> getAllEvents();
    EventResponse getEventById(Long id);
    EventResponse createEvent(EventRequest request);
    EventResponse updateEvent(Long id, EventUpdateRequest request);
    void deleteEvent(Long id);
}
