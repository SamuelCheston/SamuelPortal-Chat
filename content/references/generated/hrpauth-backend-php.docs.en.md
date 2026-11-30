---
title: HRPAuth-Backend-PHP documentation
url: https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/docs/api-endpoints-analysis.md
publishedAt: 2026-08-14
summary: The PHP-based backend of HRPAuth.
tags: backend, deprecated, ha-ecosystem, hrpauth, legacy, minecraft, php
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/HRPAuth-Backend-PHP
branch: 525
fetchedAt: 2026-11-30T09:56:02.204Z
---
# HRPAuth-Backend-PHP documentation

> Source: https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/docs/api-endpoints-analysis.md
> Repository: CoreMatch/HRPAuth-Backend-PHP
> Branch: 525
> Description: The PHP-based backend of HRPAuth.
> Topics: backend, deprecated, ha-ecosystem, hrpauth, legacy, minecraft, php
> Last updated: 2026-08-14
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/api-endpoints-analysis.md

Source: https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/docs/api-endpoints-analysis.md

# HRPAuth backend API endpoint analysis report

## 0. Root-path API (Backend Status)

### Request entry
- **URL**: `/status`
- **Method**: GET
- **Route handler**: inline handling (`public/index.php`)

### Request value type
- **Content-Type**: `application/json`

### Request parameters
None

### Processing operations
1. Return backend status information

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Usage |
|--------|----------|------|
| 200 | JSON: `{"status": "online", "backend": {"name": "string", "url": "string", "version": "string", "php_version": "string", "server_time": "string"}, "message": "string"}` | Return backend status |

## 0.1 Yggdrasil metadata API

### Request entry
- **URL**: `/`
- **Method**: GET
- **Route handler**: `modules/zggdrasilapi/src/meta.php`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
None

### Processing operations
1. Return Yggdrasil API server metadata

### Return value type
- **Content-Type**: `application/json`

### Expected return value
```json
{
  "meta": {
    "serverName": "string",
    "implementationName": "string",
    "implementationVersion": "string",
    "links": {
      "homepage": "string",
      "register": "string"
    },
    "feature.non_email_login": "boolean",
    "feature.legacy_skin_api": "boolean",
    "feature.no_mojang_namespace": "boolean",
    "feature.enable_mojang_anti_features": "boolean",
    "feature.enable_profile_key": "boolean",
    "feature.username_check": "boolean"
  },
  "skinDomains": ["string"],
  "signaturePublickey": "string"
}
```

## 1. Login API

### Request entry
- **URL**: `/login`
- **Method**: POST
- **Route handler**: `controllers/AuthController@login`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| email | string | yes | user email address |
| password | string | yes | user password |

### Filesystem and database operations
- **Database operations**:
  - Query user information: `SELECT uid, password, totp FROM users WHERE email = ? LIMIT 1`
  - Update user token: `UPDATE users SET remember_token = ? WHERE uid = ?`

### Processing operations
1. Verify the request method is POST
2. Parse the JSON request data
3. Validate the email format
4. Query user information (including the totp field)
5. Verify the password
6. Generate a random token
7. Update the user token in the database
8. Determine whether the user has TOTP configured (check whether the totp field has content)
9. Return the login result (including TOTP status)

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `{"success": true, "message": "Login successful", "token": "string", "uid": "number", "totp": "number"}` | - | Login succeeded; returns the user token, uid and TOTP status |
| 400 | - | `{"success": false, "message": "Invalid email"}` | Invalid email format |
| 401 | - | `{"success": false, "message": "Email or password incorrect"}` | Wrong email or password |
| 405 | - | `{"success": false, "message": "Method Not Allowed"}` | Wrong request method |

### Return field description
| Field | Type | Description |
|--------|------|------|
| success | boolean | whether login succeeded |
| message | string | operation result message |
| token | string | user login token, used for authenticating subsequent requests |
| uid | number | unique user identifier |
| totp | number | TOTP status: `1` means the user has configured TOTP, `0` means not configured |

## 2. Register API

### Request entry
- **URL**: `/register`
- **Method**: POST
- **Route handler**: `controllers/AuthController@register`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| email | string | yes | user email address |
| username | string | yes | username |
| password | string | yes | user password |

### Filesystem and database operations
- **Database operations**:
  - Check whether the email exists: `SELECT uid FROM users WHERE email = ? LIMIT 1`
  - Create the user: `INSERT INTO users (email, username, score, password, ip, last_sign_at, register_at, verified, verification_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`

### Processing operations
1. Verify the request method is POST
2. Parse the JSON request data
3. Validate the email format
4. Validate the username length
5. Validate the password length
6. Connect to the database
7. Check whether the email is already registered
8. Hash the password
9. Insert the user data
10. Return the registration result

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `{"success": true, "uid": "number", "message": "Register successful"}` | - | Registration succeeded; returns the user uid |
| 400 | - | `{"success": false, "message": "Invalid email"}` | Invalid email format |
| 400 | - | `{"success": false, "message": "Username too short"}` | Username too short |
| 400 | - | `{"success": false, "message": "Password too short"}` | Password too short |
| 409 | - | `{"success": false, "message": "Email already registered"}` | Email already registered |
| 405 | - | `{"success": false, "message": "Method Not Allowed"}` | Wrong request method |
| 500 | - | `{"success": false, "message": "Database error"}` | Database error |

## 3. Email verification API

### Request entry
- **URL**: `/email-verification`
- **Method**: POST
- **Route handler**: `controllers/EmailVerificationController@handle`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
The request parameters differ depending on the action parameter:

#### 3.1 Send test email (`action=send-test-email`)
| Parameter | Type | Required | Description |
|--------|------|------|------|
| action | string | yes | fixed value "send-test-email" |
| to | string | yes | recipient email address |
| subject | string | yes | email subject |
| message | string | yes | email content |

#### 3.2 Send verification code (`action=send-verification-code`)
| Parameter | Type | Required | Description |
|--------|------|------|------|
| action | string | yes | fixed value "send-verification-code" |
| email | string | yes | user email address |

#### 3.3 Verify verification code (`action=verify-code`)
| Parameter | Type | Required | Description |
|--------|------|------|------|
| action | string | yes | fixed value "verify-code" |
| email | string | yes | user email address |
| code | string | yes | verification code |

### Filesystem and database operations
- **Filesystem operations**:
  - Send email: connect to the SMTP server using fsockopen
- **Database operations**:
  - Update user verification status: `UPDATE users SET verified = 1 WHERE email = ?`
- **Cache operations**:
  - Store verification code: `storeVerificationCode($email, $code)`
  - Get verification code: `getVerificationCode($email)`
  - Delete verification code: `deleteVerificationCode($email)`

### Processing operations
1. Verify the request method is POST
2. Parse the JSON request data
3. Execute different operations according to the action parameter:
   - **send-test-email**: validate parameters, send a test email
   - **send-verification-code**: validate the email, check whether a code was already sent, generate a code, store the code, send the email
   - **verify-code**: validate the email and code, delete the code, update the user verification status
4. Return the operation result

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `{"success": true, "message": "Email sent successfully", "data": {"to": "string", "subject": "string"}}` | - | Test email sent successfully |
| 200 | `{"success": true, "message": "Verification code sent successfully"}` | - | Verification code sent successfully |
| 200 | `{"success": true, "message": "Verification successful"}` | - | Verification code verified successfully |
| 400 | - | `{"success": false, "message": "Recipient email cannot be empty"}` | Test email recipient address is empty |
| 400 | - | `{"success": false, "message": "Invalid recipient email format"}` | Test email recipient address format invalid |
| 400 | - | `{"success": false, "message": "Email subject cannot be empty"}` | Email subject is empty |
| 400 | - | `{"success": false, "message": "Email content cannot be empty"}` | Email content is empty |
| 400 | - | `{"success": false, "message": "Invalid email"}` | Invalid email format |
| 400 | - | `{"success": false, "message": "Verification code is required"}` | Verification code is empty |
| 400 | - | `{"success": false, "message": "Verification code expired or not found"}` | Verification code expired or not found |
| 400 | - | `{"success": false, "message": "Invalid verification code"}` | Wrong verification code |
| 400 | - | `{"success": false, "message": "Invalid action"}` | Invalid action |
| 404 | - | `{"success": false, "message": "User not found or already verified"}` | User not found or already verified |
| 405 | - | `{"success": false, "message": "Method Not Allowed"}` | Wrong request method |
| 429 | - | `{"success": false, "message": "Verification code already sent, please wait"}` | Verification code already sent, please wait |
| 500 | - | `{"success": false, "message": "Failed to store verification code"}` | Failed to store verification code |
| 500 | - | `{"success": false, "message": "Failed to update verification status"}` | Failed to update verification status |
| 500 | - | `{"success": false, "message": "错误信息"}` | Email sending failed |

## 4. Get user information API

### Request entry
- **URL**: `/user`
- **Method**: POST
- **Route handler**: `controllers/UserController@getUser`

### Request value type
- **Content-Type**: `application/json` (form data or URL parameters are also supported)

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| remember_token | string | yes | user login token |
| uid | string | no | unique user identifier |
| email | string | no | user email address |

### Filesystem and database operations
- **Database operations**:
  - Query user information: `SELECT uid, email, username, avatar, verified FROM users WHERE remember_token = ? [AND uid = ?] [AND email = ?]`
  - Fallback query (without the avatar field): `SELECT uid, email, username, verified FROM users WHERE remember_token = ? [AND uid = ?] [AND email = ?]`

### Processing operations
1. Start the session
2. Connect to the database
3. Obtain parameters from different sources:
   - JSON data of the POST request
   - Form data of the POST request
   - URL parameters
4. Validate that the token is not empty
5. Build query conditions, adding uid and email comparisons according to the provided parameters
6. Try to query user information (with the avatar field)
7. If that fails, try the fallback query (without the avatar field)
8. Verify whether the user exists
9. Build the user data
10. Return user information

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `{"success": true, "message": "获取用户信息成功", "data": {"uid": "number", "email": "string", "username": "string", "avatar": "string|null", "verified": "boolean"}}` | - | User information retrieved successfully |
| 200 | - | `{"success": false, "message": "未登录或登录已过期"}` | Token is empty |
| 200 | - | `{"success": false, "message": "用户不存在或token无效"}` | User not found or token invalid |
| 200 | - | `{"success": false, "message": "服务器错误"}` | Database error |

## 5. Logout API

### Request entry
- **URL**: `/logout`
- **Method**: GET
- **Route handler**: `controllers/AuthController@logout`

### Request value type
- **Content-Type**: no specific requirement

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| remember_token | string | no | user login token |

### Filesystem and database operations
- **Database operations**:
  - Clear the user token: `UPDATE users SET remember_token = NULL WHERE remember_token = ?`
- **Session operations**:
  - Clear session data: `$_SESSION = []`
  - Destroy the session: `session_destroy()`

### Processing operations
1. Start the session
2. Obtain the token from different sources:
   - JSON data of the POST request
   - Form data of the POST request
   - URL parameters
3. If the token exists, clear it in the database
4. Clear the session data
5. Destroy the session
6. Redirect to the login page

### Return value type
- **Content-Type**: no specific return value; a redirect is performed

### Expected return value usage
- Perform logout and redirect to the login page

## 6. Test user API (for development)

### Request entry
- **URL**: `/test-user`
- **Method**: GET
- **Route handler**: inline handling (`public/index.php`)

### Request value type
- **Content-Type**: `application/json`

### Request parameters
None

### Processing operations
1. Load UserController
2. Call the getUser method

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | - | - | test endpoint |

## 7. TOTP generation API

### Request entry
- **URL**: `/totpgen`
- **Method**: GET
- **Route handler**: `controllers/TOTPController@generate`

### Request value type
- **Content-Type**: no specific requirement

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| secret | string | yes | TOTP secret |

### Filesystem and database operations
- **None**

### Processing operations
1. Validate that the secret parameter exists
2. Generate a TOTP verification code
3. Return the verification code

### Return value type
- **Content-Type**: `text/plain`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `6-digit numeric verification code as a string` | - | Generate a TOTP verification code |
| 400 | - | `Missing secret` | secret parameter missing |

## 7.1 TOTP setup API

### Request entry
- **URL**: `/totp/setup`
- **Method**: POST
- **Route handler**: `controllers/TOTPController@setupTOTP`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| email | string | yes | user email address |
| remtoken | string | yes | user login token |

### Filesystem and database operations
- **Database operations**:
  - Query user information: `SELECT uid FROM users WHERE email = ? AND remember_token = ? LIMIT 1`
  - Update the TOTP secret: `UPDATE users SET totp = ? WHERE uid = ?`

### Processing operations
1. Verify the request method is POST
2. Parse the JSON request data
3. Validate the email and remtoken parameters
4. Validate the email format
5. Connect to the database
6. Verify the user credentials (email + remember_token)
7. Generate a 20-character base32-encoded TOTP secret
8. Store the secret in the totp field of the users table
9. Return the result

### Return value type
- **Content-Type**: `application/json`

### Expected return value usage
| Status code | Success response | Failure response | Usage |
|--------|----------|----------|------|
| 200 | `{"success": true, "totpkey": "string"}` | - | TOTP secret generated successfully |
| 400 | - | `{"success": false, "message": "Missing email or remtoken"}` | Parameters missing |
| 400 | - | `{"success": false, "message": "Invalid email"}` | Invalid email format |
| 401 | - | `{"success": false, "message": "Invalid email or remtoken"}` | User authentication failed |
| 405 | - | `{"success": false, "message": "Method Not Allowed"}` | Wrong request method |
| 500 | - | `{"success": false, "message": "Database connection error"}` | Database connection error |

## 7.2 TOTP verification API

### Request entry
- **URL**: `/totp/verify`
- **Method**: POST
- **Route handler**: `controllers/TOTPController@verifyTOTP`

### Request value type
- **Content-Type**: `application/json`

### Request parameters
| Parameter | Type | Required | Description |
|--------|------|------|------|
| email | string | yes | user email address |
| passcode | string | yes | TOTP verification code entered by the user (6 digits) |

### Filesystem and database operations
- **Database operations**:
  - Query user information: `SELECT uid, totp, remember_token FROM users WHERE email = ? LIMIT 1`

### Processing operations
1. Verify the request method is POST
2. Parse the JSON request data
3. Validate the email and passcode parameters
