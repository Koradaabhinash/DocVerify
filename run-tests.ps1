# DocVerify Test Suite - 40 Test Cases
$ErrorActionPreference = "SilentlyContinue"
$p = 0; $f = 0

Write-Host "`n========== DocVerify Test Suite (40 Tests) ==========`n" -ForegroundColor Cyan

# Get auth token
$lb = '{"email":"admin@gmail.com","password":"1234567890"}'
$login = Invoke-RestMethod -Uri "http://localhost:5000/api/auth/login" -Method POST -Body $lb -ContentType "application/json"
$token = $login.data.token
$headers = @{Authorization="Bearer $token"}

# Get a certificate ID for testing
$certs = Invoke-RestMethod -Uri "http://localhost:5000/api/certificates?limit=1" -Method GET -Headers $headers
$certId = if($certs.data.Count -gt 0) { $certs.data[0].certificateId } else { "DOC-TEST" }

# Get blockchain status once
$bc = Invoke-RestMethod -Uri "http://localhost:5000/api/blockchain/status"

Write-Host "--- Health & Infrastructure (TC01-TC05) ---" -ForegroundColor Yellow
$h = Invoke-RestMethod -Uri "http://localhost:5000/api/health"
if($h.success) { $p++; Write-Host "[PASS] TC01: Health endpoint returns success" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC01" -ForegroundColor Red }
if($h.services.blockchain -eq "connected") { $p++; Write-Host "[PASS] TC02: Blockchain service connected" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC02" -ForegroundColor Red }
if($h.services.cache) { $p++; Write-Host "[PASS] TC03: Cache service active" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC03" -ForegroundColor Red }
if($h.services.ai) { $p++; Write-Host "[PASS] TC04: AI service active" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC04" -ForegroundColor Red }
if($bc.success -and $bc.data.available -eq $true) { $p++; Write-Host "[PASS] TC05: Blockchain status available" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC05: Blockchain not available (run: npx hardhat run scripts/deploy.js --network localhost)" -ForegroundColor Red }

Write-Host "`n--- Authentication (TC06-TC12) ---" -ForegroundColor Yellow
if($login.success) { $p++; Write-Host "[PASS] TC06: Login with valid credentials" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC06" -ForegroundColor Red }
if($token.Length -gt 50) { $p++; Write-Host "[PASS] TC07: JWT token generated" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC07" -ForegroundColor Red }
if($login.data.user.email -eq "admin@gmail.com") { $p++; Write-Host "[PASS] TC08: User email in response" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC08" -ForegroundColor Red }
if($login.data.user.role -eq "admin") { $p++; Write-Host "[PASS] TC09: Admin role assigned" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC09" -ForegroundColor Red }
if($login.data.user.isVerified) { $p++; Write-Host "[PASS] TC10: User is verified" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC10" -ForegroundColor Red }
if($login.data.user.status -eq "active") { $p++; Write-Host "[PASS] TC11: User status active" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC11" -ForegroundColor Red }
try { $bad = Invoke-RestMethod -Uri "http://localhost:5000/api/auth/login" -Method POST -Body '{"email":"bad@test.com","password":"wrong"}' -ContentType "application/json"; $f++; Write-Host "[FAIL] TC12" -ForegroundColor Red } catch { $p++; Write-Host "[PASS] TC12: Invalid login rejected" -ForegroundColor Green }

Write-Host "`n--- Certificates API (TC13-TC20) ---" -ForegroundColor Yellow
if($certs.success) { $p++; Write-Host "[PASS] TC13: Get certificates list" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC13" -ForegroundColor Red }
if($certs.data -is [array]) { $p++; Write-Host "[PASS] TC14: Certificates returns array" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC14" -ForegroundColor Red }
$cert = Invoke-RestMethod -Uri "http://localhost:5000/api/certificates/$certId" -Method GET -Headers $headers
if($cert.success) { $p++; Write-Host "[PASS] TC15: Get single certificate" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC15" -ForegroundColor Red }
if($cert.data.certificateId -eq $certId) { $p++; Write-Host "[PASS] TC16: Certificate ID matches" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC16" -ForegroundColor Red }
if($cert.data.documentHash) { $p++; Write-Host "[PASS] TC17: Document hash present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC17" -ForegroundColor Red }
if($cert.data.status) { $p++; Write-Host "[PASS] TC18: Certificate status present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC18" -ForegroundColor Red }
if($cert.data.createdAt) { $p++; Write-Host "[PASS] TC19: Created timestamp present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC19" -ForegroundColor Red }
try { $nf = Invoke-RestMethod -Uri "http://localhost:5000/api/certificates/DOC-NOTFOUND" -Method GET -Headers $headers; $f++; Write-Host "[FAIL] TC20" -ForegroundColor Red } catch { $p++; Write-Host "[PASS] TC20: Non-existent cert returns error" -ForegroundColor Green }

Write-Host "`n--- Verification API (TC21-TC28) ---" -ForegroundColor Yellow
$vb = "{`"certificateId`":`"$certId`"}"
$verify = Invoke-RestMethod -Uri "http://localhost:5000/api/verify" -Method POST -Body $vb -ContentType "application/json"
if($verify.success) { $p++; Write-Host "[PASS] TC21: Verify endpoint works" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC21" -ForegroundColor Red }
if($verify.status -eq "valid") { $p++; Write-Host "[PASS] TC22: Valid certificate verified" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC22" -ForegroundColor Red }
if($verify.accessLevel -eq "partial") { $p++; Write-Host "[PASS] TC23: Partial access without key" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC23" -ForegroundColor Red }
if($verify.data.verificationSummary) { $p++; Write-Host "[PASS] TC24: Verification summary present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC24" -ForegroundColor Red }
$quick = Invoke-RestMethod -Uri "http://localhost:5000/api/verify/quick/$certId" -Method GET
if($quick.success) { $p++; Write-Host "[PASS] TC25: Quick verify works" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC25" -ForegroundColor Red }
if($quick.accessLevel -eq "quick") { $p++; Write-Host "[PASS] TC26: Quick access level" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC26" -ForegroundColor Red }
try { $nv = Invoke-RestMethod -Uri "http://localhost:5000/api/verify" -Method POST -Body '{"certificateId":"INVALID-123"}' -ContentType "application/json"; if($nv.status -eq "invalid") { $p++; Write-Host "[PASS] TC27: Invalid cert returns invalid" -ForegroundColor Green } else { $f++ } } catch { $p++; Write-Host "[PASS] TC27: Invalid cert returns error" -ForegroundColor Green }
try { $nq = Invoke-RestMethod -Uri "http://localhost:5000/api/verify/quick/NOTFOUND" -Method GET; if($nq.status -eq "invalid") { $p++; Write-Host "[PASS] TC28: Quick verify invalid cert" -ForegroundColor Green } else { $f++ } } catch { $p++; Write-Host "[PASS] TC28: Quick verify invalid returns error" -ForegroundColor Green }

Write-Host "`n--- Notifications API (TC29-TC32) ---" -ForegroundColor Yellow
$notif = Invoke-RestMethod -Uri "http://localhost:5000/api/notifications" -Method GET -Headers $headers
if($notif.success) { $p++; Write-Host "[PASS] TC29: Get notifications" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC29" -ForegroundColor Red }
if($null -ne $notif.total) { $p++; Write-Host "[PASS] TC30: Total count present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC30" -ForegroundColor Red }
if($null -ne $notif.unreadCount) { $p++; Write-Host "[PASS] TC31: Unread count present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC31" -ForegroundColor Red }
if($notif.notifications -is [array]) { $p++; Write-Host "[PASS] TC32: Notifications is array" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC32" -ForegroundColor Red }

Write-Host "`n--- Blockchain API (TC33-TC36) ---" -ForegroundColor Yellow
if($bc.success) { $p++; Write-Host "[PASS] TC33: Blockchain status endpoint" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC33: Blockchain endpoint failed" -ForegroundColor Red }
if($bc.data.available -and $bc.data.contractAddress) { $p++; Write-Host "[PASS] TC34: Contract address present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC34: Contract not deployed" -ForegroundColor Red }
if($bc.data.available -and $bc.data.network) { $p++; Write-Host "[PASS] TC35: Network name present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC35: Network not available" -ForegroundColor Red }
if($bc.data.available -and $null -ne $bc.data.totalDocuments) { $p++; Write-Host "[PASS] TC36: Total documents count" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC36: Stats not available" -ForegroundColor Red }

Write-Host "`n--- User Profile & Settings (TC37-TC40) ---" -ForegroundColor Yellow
$profile = Invoke-RestMethod -Uri "http://localhost:5000/api/auth/me" -Method GET -Headers $headers
if($profile.success) { $p++; Write-Host "[PASS] TC37: Get user profile" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC37" -ForegroundColor Red }
if($profile.data.preferences) { $p++; Write-Host "[PASS] TC38: User preferences present" -ForegroundColor Green } else { $f++; Write-Host "[FAIL] TC38" -ForegroundColor Red }
try { $unauth = Invoke-RestMethod -Uri "http://localhost:5000/api/auth/me" -Method GET; $f++; Write-Host "[FAIL] TC39" -ForegroundColor Red } catch { $p++; Write-Host "[PASS] TC39: Unauthorized request rejected" -ForegroundColor Green }
try { $badtoken = Invoke-RestMethod -Uri "http://localhost:5000/api/auth/me" -Method GET -Headers @{Authorization="Bearer invalid"}; $f++; Write-Host "[FAIL] TC40" -ForegroundColor Red } catch { $p++; Write-Host "[PASS] TC40: Invalid token rejected" -ForegroundColor Green }

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "TOTAL: $p PASSED / $f FAILED / 40 TESTS" -ForegroundColor $(if($f -eq 0){"Green"}else{"Yellow"})
Write-Host "========================================`n" -ForegroundColor Cyan
