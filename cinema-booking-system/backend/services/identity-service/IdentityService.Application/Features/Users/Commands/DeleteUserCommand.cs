using FluentValidation;
using IdentityService.Application.Contracts;
using IdentityService.Application.Exceptions;
using IdentityService.Application.Messages;
using IdentityService.Domain.Interfaces;
using MassTransit;
using MediatR;
using System.Threading;
using System.Threading.Tasks;

namespace IdentityService.Application.Features.Users.Commands;

public record DeleteUserCommand(long UserId) : IRequest;

public class DeleteUserCommandValidator : AbstractValidator<DeleteUserCommand>
{
    public DeleteUserCommandValidator()
    {
        RuleFor(x => x.UserId)
            .GreaterThan(0).WithMessage("UserId must be a positive number.");
    }
}

public class DeleteUserCommandHandler : IRequestHandler<DeleteUserCommand>
{
    private readonly IUserRepository _userRepository;
    private readonly IKeycloakAdminClient _keycloakAdmin;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPublishEndpoint _publishEndpoint;

    public DeleteUserCommandHandler(
        IUserRepository userRepository,
        IKeycloakAdminClient keycloakAdmin,
        IUnitOfWork unitOfWork,
        IPublishEndpoint publishEndpoint)
    {
        _userRepository = userRepository;
        _keycloakAdmin = keycloakAdmin;
        _unitOfWork = unitOfWork;
        _publishEndpoint = publishEndpoint;
    }

    public async Task Handle(DeleteUserCommand request, CancellationToken cancellationToken)
    {
        var user = await _userRepository.GetByIdAsync(request.UserId, cancellationToken)
            ?? throw new UserNotFoundException(request.UserId);

        if (!string.IsNullOrWhiteSpace(user.KeycloakId))
        {
            await _keycloakAdmin.DeleteUserAsync(user.KeycloakId, cancellationToken);
        }

        user.Deactivate();
        _userRepository.Update(user);

        var payload = new UserDeletedPayload(user.Id, user.KeycloakId, user.Email);
        var envelope = new EventEnvelope<UserDeletedPayload>
        {
            EventType = "user.deleted",
            Source = "identity-service",
            Payload = payload
        };
        await _publishEndpoint.Publish(envelope, cancellationToken);

        await _unitOfWork.SaveChangesAsync(cancellationToken);
    }
}
