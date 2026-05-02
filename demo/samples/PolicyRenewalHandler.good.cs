// PolicyRenewalHandler.cs
// DEMO FILE — quality: GOOD
// Expected findings: maybe 1-2 NITs at most. Should get APPROVE.

using MediatR;
using Microsoft.Extensions.Logging;
using Polly;
using System.Diagnostics;

namespace MSI.Core.Apis.Handlers;

public record PolicyRenewalCommand(int PolicyId, string TenantId) : IRequest<Result<RenewalResult>>;

public sealed class PolicyRenewalHandler : IRequestHandler<PolicyRenewalCommand, Result<RenewalResult>>
{
    private readonly IPolicyRepository   _policies;
    private readonly IRateServiceClient  _rateClient;
    private readonly ILogger<PolicyRenewalHandler> _log;
    private static readonly ActivitySource _tracer = new("MSI.Renewals");

    public PolicyRenewalHandler(
        IPolicyRepository  policies,
        IRateServiceClient rateClient,
        ILogger<PolicyRenewalHandler> log)
    {
        _policies   = policies;
        _rateClient = rateClient;
        _log        = log;
    }

    public async Task<Result<RenewalResult>> Handle(
        PolicyRenewalCommand request,
        CancellationToken ct)
    {
        using var span = _tracer.StartActivity("PolicyRenewal")
            ?.SetTag("policy.id",  request.PolicyId)
            ?.SetTag("tenant.id",  request.TenantId);

        _log.LogInformation(
            "Starting renewal for policy {PolicyId} tenant {TenantId}",
            request.PolicyId, request.TenantId);

        var policy = await _policies.GetByIdAsync(request.PolicyId, ct);
        if (policy is null)
        {
            _log.LogWarning("Policy {PolicyId} not found", request.PolicyId);
            return Result.Fail<RenewalResult>($"Policy {request.PolicyId} not found");
        }

        var rateResult = await _rateClient.GetRateAsync(request.TenantId, ct);
        if (rateResult.IsFailure)
        {
            _log.LogError("Rate service unavailable for tenant {TenantId}: {Error}",
                request.TenantId, rateResult.Error);
            return Result.Fail<RenewalResult>("Rate service unavailable");
        }

        policy.ApplyRenewal(rateResult.Value.Factor, DateTimeOffset.UtcNow);

        await _policies.SaveAsync(policy, ct);

        _log.LogInformation(
            "Renewal complete for policy {PolicyId} at rate {Factor}",
            request.PolicyId, rateResult.Value.Factor);

        return Result.Ok(new RenewalResult(request.PolicyId, rateResult.Value.Factor));
    }
}

public sealed record RenewalResult(int PolicyId, decimal Factor);