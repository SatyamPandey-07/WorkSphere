# Web Push Notifications API (/api/push)

Documentation for how /api/push handles subscription registration, expiration cleanup, and notification delivery.

## 1. Related Route Files
- src/app/api/push/subscribe/route.ts
- src/app/api/push/unsubscribe/route.ts
- src/app/api/push/vapid-public-key/route.ts

## 2. Setup Steps
1. Generate a VAPID key pair using web-push:

    npx web-push generate-vapid-keys

2. Add the keys to your local .env file:

    NEXT_PUBLIC_VAPID_PUBLIC_KEY=<your-public-key>
    VAPID_PRIVATE_KEY=<your-private-key>
    VAPID_SUBJECT=mailto:admin@worksphere.example

3. Register the service worker on the client and subscribe via PushManager.subscribe() using the public VAPID key.

## 3. Subscription Registration
- Endpoint: POST /api/push (or the corresponding subscribe route under src/app/api/push/).
- Authenticates the user session, validates the subscription endpoint and keys (p256dh, auth), and persists or updates the record for the user.

Sample registration payload:

    {
      "endpoint": "https://fcm.googleapis.com/fcm/send/example-token",
      "expirationTime": null,
      "keys": {
        "p256dh": "BG...base64url...",
        "auth": "k8...base64url..."
      }
    }

## 4. Expiration & Cleanup
- Subscriptions with a past expirationTime or that return HTTP 404 / 410 Gone from the push service during delivery are treated as expired/invalid.
- Expired subscriptions should be removed from storage so subsequent broadcasts do not repeatedly fail.

## 5. Notification Delivery
- Server constructs a JSON notification payload and dispatches it via web-push to each active subscription for the target user.
- Delivery errors are logged per subscription; 404/410 responses trigger cleanup while transient 5xx/network errors can be retried.

Sample notification payload:

    {
      "title": "Booking Confirmed",
      "body": "Your desk reservation starts in 15 minutes.",
      "url": "/bookings",
      "icon": "/icons/icon-192x192.png"
    }
