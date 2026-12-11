using IdentityService.Application.DTOs;
using IdentityService.Domain.Interfaces;
using MediatR;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace IdentityService.Application.Features.Internal.Queries;

public record GetUsersByIdsInternalQuery(IReadOnlyCollection<long> Ids) : IRequest<IReadOnlyList<UserSummaryDto>>;

public class GetUsersByIdsInternalQueryHandler : IRequestHandler<GetUsersByIdsInternalQuery, IReadOnlyList<UserSummaryDto>>
{
    private readonly IUserRepository _userRepository;

    public GetUsersByIdsInternalQueryHandler(IUserRepository userRepository)
    {
        _userRepository = userRepository;
    }

    public async Task<IReadOnlyList<UserSummaryDto>> Handle(GetUsersByIdsInternalQuery request, CancellationToken cancellationToken)
    {
        if (request.Ids == null || request.Ids.Count == 0)
        {
            return Array.Empty<UserSummaryDto>();
        }

        var users = await _userRepository.GetByIdsAsync(request.Ids, cancellationToken);
        return users
            .Select(u => new UserSummaryDto(u.Id, u.FullName, u.Email, u.Phone))
            .ToList();
    }
}
