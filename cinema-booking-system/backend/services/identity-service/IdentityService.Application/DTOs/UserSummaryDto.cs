namespace IdentityService.Application.DTOs;

public record UserSummaryDto(long Id, string FullName, string Email, string? Phone);
