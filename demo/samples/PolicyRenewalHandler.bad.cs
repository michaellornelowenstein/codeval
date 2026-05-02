// PolicyRenewalHandler.cs
// DEMO FILE — quality: BAD
// Expected findings: BLOCKER (credential), MAJOR (Thread.Sleep, .Result, empty catch),
//                   MINOR (Console.WriteLine, hardcoded localhost), NIT (naming)

using System;
using System.Net.Http;
using MediatR;
using Newtonsoft.Json;

namespace MSI.Core.Apis.Handlers
{
    public class PolicyRenewalCommand : IRequest<RenewalResult>
    {
        public int PolicyId { get; set; }
        public string TenantId { get; set; }
    }

    public class PolicyRenewalHandler : IRequestHandler<PolicyRenewalCommand, RenewalResult>
    {
        // BLOCKER: hardcoded credential
        private readonly string _dbPassword = "Msi@Prod2024!";
        private readonly string _connectionString = "Server=msi-prod-sql.database.windows.net;Password=Msi@Prod2024!;";

        private readonly HttpClient _http;

        public PolicyRenewalHandler()
        {
            // MAJOR: no Polly, no retry, no circuit breaker
            _http = new HttpClient();
        }

        public async Task<RenewalResult> Handle(PolicyRenewalCommand request, CancellationToken ct)
        {
            Console.WriteLine($"Starting renewal for policy {request.PolicyId}");

            // MAJOR: blocking on async — deadlock risk
            var existing = GetPolicyAsync(request.PolicyId).Result;

            if (existing == null)
            {
                // MAJOR: swallowing null silently
                return null;
            }

            try
            {
                // MINOR: hardcoded localhost — will never work in non-dev
                var response = _http.GetAsync($"http://localhost:5001/api/rates/{request.TenantId}").Result;
                var rateJson  = response.Content.ReadAsStringAsync().Result;
                var rate      = JsonConvert.DeserializeObject<RateResult>(rateJson);

                // BLOCKER: insurance rate hardcoded as fallback
                var finalRate = rate?.Factor ?? 1.043m;

                // MAJOR: Thread.Sleep in async handler
                Thread.Sleep(2000);

                existing.RenewalRate   = finalRate;
                existing.RenewalStatus = "PENDING";

                // TODO: actually save the renewal — not implemented yet
                // FIXME: what happens if rate service is down?

                return new RenewalResult { Success = true, PolicyId = request.PolicyId };
            }
            catch (Exception)
            {
                // MAJOR: empty catch — exception silently eaten
            }

            return new RenewalResult { Success = false };
        }

        private async Task<Policy> GetPolicyAsync(int id)
        {
            // NIT: magic number
            if (id <= 0) return null;
            // stub
            return await Task.FromResult(new Policy { Id = id });
        }
    }

    public record RenewalResult { public bool Success { get; set; } public int PolicyId { get; set; } }
    public record Policy        { public int Id { get; set; } public decimal RenewalRate { get; set; } public string RenewalStatus { get; set; } }
    public record RateResult    { public decimal Factor { get; set; } }
}