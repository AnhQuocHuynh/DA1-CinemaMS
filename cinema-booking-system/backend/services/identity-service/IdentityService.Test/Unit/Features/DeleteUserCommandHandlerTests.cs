using FluentAssertions;
using IdentityService.Application.Contracts;
using IdentityService.Application.Exceptions;
using IdentityService.Application.Features.Users.Commands;
using IdentityService.Application.Messages;
using IdentityService.Domain.Entities;
using IdentityService.Domain.Interfaces;
using MassTransit;
using Moq;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace IdentityService.Test.Unit.Features;

public class DeleteUserCommandHandlerTests
{
    private readonly Mock<IUserRepository> _userRepoMock = new();
    private readonly Mock<IKeycloakAdminClient> _keycloakAdminMock = new();
    private readonly Mock<IUnitOfWork> _unitOfWorkMock = new();
    private readonly Mock<IPublishEndpoint> _publishEndpointMock = new();

    private DeleteUserCommandHandler CreateHandler() =>
        new(_userRepoMock.Object, _keycloakAdminMock.Object, _unitOfWorkMock.Object, _publishEndpointMock.Object);

    [Fact]
    public async Task Handle_ValidUser_DeletesFromKeycloakDeactivatesPublishesOutboxAndSaves()
    {
        var user = new User("kc-42", "user@cinema.vn", "Test User");
        _userRepoMock.Setup(r => r.GetByIdAsync(42L, It.IsAny<CancellationToken>()))
            .ReturnsAsync(user);

        await CreateHandler().Handle(new DeleteUserCommand(42L), CancellationToken.None);

        user.Active.Should().BeFalse();
        _keycloakAdminMock.Verify(k => k.DeleteUserAsync("kc-42", It.IsAny<CancellationToken>()), Times.Once);
        _userRepoMock.Verify(r => r.Update(user), Times.Once);
        _publishEndpointMock.Verify(p => p.Publish(
            It.Is<EventEnvelope<UserDeletedPayload>>(e =>
                e.EventType == "user.deleted" &&
                e.Source == "identity-service" &&
                e.Payload.KeycloakId == "kc-42" &&
                e.Payload.Email == "user@cinema.vn"),
            It.IsAny<CancellationToken>()), Times.Once);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Handle_UserNotFound_ThrowsUserNotFoundException()
    {
        _userRepoMock.Setup(r => r.GetByIdAsync(999L, It.IsAny<CancellationToken>()))
            .ReturnsAsync((User?)null);

        var act = () => CreateHandler().Handle(new DeleteUserCommand(999L), CancellationToken.None);

        await act.Should().ThrowAsync<UserNotFoundException>();
        _keycloakAdminMock.Verify(k => k.DeleteUserAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Never);
        _unitOfWorkMock.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }
}
