# claims_processor.bad.py
# DEMO FILE — quality: MIXED (MAJOR + MINOR, no BLOCKERs)
# Expected findings: MAJOR (bare except, no logging, mutable default arg),
#                   MINOR (print debug, magic numbers), NIT (naming)

import json
import requests

# MINOR: hardcoded URL — should be config
API_URL = "http://localhost:8080/claims"

def process_claims(claims=[]):   # MAJOR: mutable default argument — shared state bug
    results = []

    for claim in claims:
        try:
            result = submit_claim(claim)
            results.append(result)
        except:                  # MAJOR: bare except — catches KeyboardInterrupt, SystemExit, everything
            pass                 # MAJOR: silently drops failed claims from results

    return results


def submit_claim(claim):
    print(f"submitting claim {claim.get('id')}")   # MINOR: print debug in production code

    # MINOR: magic numbers
    if claim.get('amount') > 50000:
        claim['priority'] = 1
    elif claim.get('amount') > 10000:
        claim['priority'] = 2
    else:
        claim['priority'] = 3

    resp = requests.post(API_URL, json=claim, timeout=30)

    # MAJOR: no status check — will silently process 500 responses as success
    data = resp.json()

    print(f"claim submitted: {data}")  # MINOR: print debug

    return data


def get_claim(id):
    # MINOR: no timeout on GET
    resp = requests.get(f"{API_URL}/{id}")
    return resp.json()


# MAJOR: script-level execution with no __main__ guard — runs on import
result = process_claims([{"id": "CLM-001", "amount": 75000}])
print(result)