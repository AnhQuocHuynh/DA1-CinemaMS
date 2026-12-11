using FluentAssertions;
using IdentityService.Application.Features.Internal.Queries;
using IdentityService.Domain.Entities;
using IdentityService.Domain.Interfaces;
using Moq;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace IdentityService.Test.Unit.Features;

public class GetUsersByIdsInternalQueryHandlerTests
{
    private readonly Mock<IUserRepository> _userRepoMock = new();

    [Fact]
    public async Task Handle_ValidIds_MapsUserSummaries()
    {
        var users = new List<User>
        {
            new("kc-1", "alice@cinema.vn", "Alice", "0901234567", null, null, true),
            new("kc-2", "bob@cinema.vn", "Bob")
        };
        _userRepoMock.Setup(r => r.GetByIdsAsync(It.IsAny<IEnumerable<long>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(users);

        var handler = new GetUsersByIdsInternalQueryHandler(_userRepoMock.Object);
        var result = await handler.Handle(new GetUsersByIdsInternalQuery(new[] { 1L, 2L }), CancellationToken.None);

        result.Should().HaveCount(2);
        result[0].FullName.Should().Be("Alice");
        result[0].Email.Should().Be("alice@cinema.vn");
        result[0].Phone.Should().Be("0901234567");
        result[1].FullName.Should().Be("Bob");
        result[1].Phone.Should().BeNull();
    }

    [Fact]
    public async Task Handle_EmptyIds_ReturnsEmptyWithoutQueryingRepository()
    {
        var handler = new GetUsersByIdsInternalQueryHandler(_userRepoMock.Object);
        var result = await handler.Handle(new GetUsersByIdsInternalQuery(new long[0]), CancellationToken.None);

        result.Should().BeEmpty();
        _userRepoMock.Verify(r => r.GetByIdsAsync(It.IsAny<IEnumerable<long>>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
