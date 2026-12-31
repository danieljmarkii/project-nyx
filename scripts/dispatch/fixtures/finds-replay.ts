// Every find of Links and Record as Linear held it on 2026-12-31 (CUL-3704): `number | direction |
// milestone | labels | states`. A state is its letter (T Todo, B Backlog, S started, D done, C
// closed unfixed) and the minute it began, UTC, in December 2026; the first is when it was filed.
// Labels and milestone are today's, not the day's. Direction: Q quiet, L loud, N neither.

export const RECORD: string[] = `
3417|Q|2 · Notes in the open|Live harm|T12-28T21:56 S12-28T22:16 D12-28T22:53
3421|Q|2 · Notes in the open|Live harm|T12-28T22:19 S12-28T23:47 D12-29T00:15
3422|Q|2 · Notes in the open||T12-28T22:25 C12-28T22:27
3428|Q|Found along the way|Gate: clinical|T12-28T23:24 S12-29T17:18 D12-29T18:01
3432|Q|2 · Notes in the open|Live harm|T12-28T23:55 S12-29T00:20 D12-29T00:57
3435|Q|Found along the way|Live harm|T12-29T00:37 S12-29T00:53 D12-29T01:27
3436|Q|Found along the way|Gate: privacy|T12-29T00:37 S12-29T01:27 D12-29T02:20
3437|Q|Found along the way|Live harm|B12-29T00:53 T12-29T00:59 S12-29T01:05 D12-29T01:53
3439|Q|Found along the way|Gate: clinical|B12-29T01:05 S12-29T17:58 D12-29T18:36
3440|Q|Found along the way|Live harm|T12-29T01:06 S12-29T01:27 D12-29T02:17
3443|Q|Found along the way|Gate: clinical|T12-29T01:28 S12-29T04:08 D12-29T14:31
3445|Q|Found along the way|Gate: clinical|T12-29T01:31 S12-29T23:44 D12-30T01:30
3448|Q|Found along the way|Gate: privacy|T12-29T01:58
3449|Q|Found along the way||B12-29T01:58
3452|Q|Found along the way|Gate: clinical|T12-29T02:32 S12-29T19:05 D12-29T19:36
3453|Q|Found along the way|Live harm|B12-29T02:46 T12-29T02:57 S12-29T15:19 D12-29T16:43
3456|N|3 · The AI trial|Gate: privacy|T12-29T03:13 S12-29T18:39 D12-29T19:18
3457|L|Before we ship||B12-29T04:27 T12-29T17:36 S12-29T22:20 D12-29T23:40
3461|N|Found along the way||B12-29T14:48 C12-29T17:36
3463|Q||Live harm|T12-29T15:23 S12-29T16:47 D12-29T17:54
3465|Q|Found along the way|Live harm|T12-29T15:48 S12-29T16:47 D12-29T17:56
3467|Q|Found along the way|Live harm|T12-29T15:54 S12-29T19:19 D12-29T21:00
3468|Q|2 · Notes in the open|Live harm|T12-29T16:05 S12-29T21:13 D12-29T22:08
3471|Q|Found along the way|Live harm|T12-29T17:09 S12-30T01:34 D12-30T02:48
3473|Q||Gate: clinical|T12-29T17:17 S12-29T17:58 D12-29T20:09
3474|Q||Gate: clinical|T12-29T17:17 S12-29T18:02 D12-29T19:12
3475|Q||Gate: clinical|T12-29T17:17 S12-29T19:15 D12-29T19:55
3477|Q|Found along the way|Live harm|T12-29T17:25 D12-30T19:33
3478|Q|Found along the way|Live harm|T12-29T17:40 S12-30T02:24 D12-30T04:00
3481|Q|Found along the way|Live harm|B12-29T18:02 T12-29T18:06 S12-31T03:56 D12-31T12:11
3483|Q||Gate: clinical|T12-29T18:28 S12-29T21:15 D12-29T21:56
3489|Q|Before we ship|Gate: clinical|T12-29T19:31 S12-29T19:56 D12-29T21:12
3490|Q|Found along the way|Live harm|T12-29T19:34 S12-29T23:47 D12-30T01:32
3491|Q|Found along the way|Live harm,Gate: clinical|T12-29T19:34 S12-29T20:11 D12-29T21:35
3492|Q|Found along the way|Live harm|T12-29T19:34 S12-29T21:57 D12-29T22:48
3494|N|Before we ship||B12-29T19:42 T12-30T22:46 S12-31T03:54 T12-31T03:54
3499|Q|Before we ship|Live harm|T12-29T20:02 S12-29T21:11 D12-30T01:28
3500|Q|Before we ship|Live harm|T12-29T20:02 S12-30T01:34 D12-30T02:23
3501|Q|Before we ship|Live harm|T12-29T20:02 S12-30T14:57 D12-30T19:32
3504|Q|Before we ship|Gate: clinical|T12-29T20:33 S12-30T01:34 D12-30T02:37
3505|Q|Found along the way|Live harm|T12-29T20:34 S12-29T22:09 D12-29T23:36
3506|Q|Found along the way|Live harm|T12-29T20:38 S12-29T21:36 D12-29T22:19
3510|Q|Found along the way|Live harm|T12-29T21:25 S12-30T13:37 D12-30T14:35
3511|Q|Found along the way|Live harm|T12-29T21:27 S12-30T01:34 D12-30T02:13
3512|Q|Before we ship|Gate: clinical|T12-29T21:29 S12-30T03:49 D12-30T15:02
3513|Q|Before we ship|Gate: clinical|T12-29T21:29 S12-30T02:38 D12-30T03:47
3515|Q|Before we ship|Live harm|T12-29T21:52 S12-30T02:49 D12-30T03:22
3519|Q|Found along the way|Live harm|T12-29T22:29 S12-29T23:44 D12-30T01:29
3520|Q|Before we ship|Live harm|T12-29T22:32 S12-30T13:37 D12-30T14:31
3521|Q|Found along the way|Live harm|T12-29T22:47 D12-30T03:48
3522|Q|Found along the way|Live harm|T12-29T22:47 D12-30T03:48
3527|Q|Found along the way|Live harm|B12-29T23:55 T12-30T00:17 S12-30T02:14 D12-30T03:45
3528|Q|Found along the way|Live harm|T12-30T00:03 S12-30T13:40 D12-30T14:55
3529|N|Found along the way||B12-30T00:08 S12-30T23:25 D12-31T00:03
3534|Q|Found along the way|Live harm|T12-30T02:04 S12-30T20:32 D12-30T22:28
3535|Q|Found along the way|Live harm|T12-30T02:04 S12-30T14:33 D12-30T15:32
3537|Q|Before we ship|Live harm|T12-30T02:16 S12-30T19:34 D12-30T20:27
3538|Q|Before we ship|Live harm|T12-30T02:19 S12-30T14:36 D12-30T15:34
3542|Q|Found along the way|Live harm,Gate: clinical|T12-30T02:51 S12-30T15:04 D12-30T17:29
3543|Q|Found along the way|Live harm|T12-30T02:58 S12-30T19:27 D12-30T23:25
3544|Q|Found along the way|Live harm|B12-30T02:58 T12-30T03:03 S12-31T13:11 D12-31T13:56
3545|Q|Before we ship|Live harm|T12-30T03:02 S12-30T03:24 D12-30T04:38
3546|Q|Before we ship|Live harm|T12-30T03:02 S12-30T03:49 D12-30T04:39
3547|Q|Found along the way|Live harm,Gate: clinical|T12-30T03:13 S12-30T15:04 D12-30T17:23
3549|Q|Found along the way|Live harm|B12-30T03:43 T12-30T03:52 D12-30T16:58
3552|Q|Before we ship|Live harm|T12-30T03:58 S12-30T04:07 D12-30T04:39
3553|Q|Before we ship|Live harm|T12-30T04:04 D12-30T16:58
3554|Q|Found along the way|Live harm|B12-30T04:12 T12-30T04:16 S12-30T15:36 D12-30T16:57
3558|Q|Found along the way|Live harm|T12-30T14:11 S12-30T17:49 D12-30T19:19
3559|Q|Found along the way||B12-30T14:28
3560|Q|Found along the way|Live harm|T12-30T14:31 S12-30T20:32 D12-30T22:27
3563|Q|Found along the way|Live harm|T12-30T14:46 S12-30T17:49 D12-30T18:46
3564|Q|Before we ship|Live harm,Gate: clinical|T12-30T14:49 S12-30T16:59 D12-30T17:43
3567|Q||Live harm|T12-30T15:02 S12-30T15:36 D12-30T17:33
3569|Q||Live harm|T12-30T15:13 S12-30T18:47 D12-30T20:32
3570|L|Found along the way||B12-30T15:13 C12-30T22:48
3574|Q|Found along the way|Live harm|B12-30T16:29 S12-31T01:00 D12-31T02:56
3575|Q||Live harm|T12-30T16:43 D12-30T17:33
3580|Q|Before we ship|Live harm|T12-30T17:17 S12-30T17:49 D12-30T18:34
3585|Q|3 · The AI trial|Gate: clinical|T12-30T18:01 S12-30T18:36 D12-30T20:29
3586|N|Found along the way|Gate: privacy|B12-30T18:01 S12-31T13:12 D12-31T15:12
3587|Q|Found along the way||B12-30T18:14
3590|Q|Found along the way|Live harm|T12-30T18:59 S12-30T23:28 D12-31T00:24
3594|Q|Found along the way|Live harm|T12-30T19:32 S12-30T20:35 D12-30T22:26
3595|Q|Found along the way|Live harm|T12-30T19:33 S12-30T23:28 D12-31T00:23
3597|Q|Found along the way|Live harm|T12-30T19:40 S12-30T23:39 D12-31T00:46
3598|Q|Found along the way|Live harm|T12-30T19:44 S12-31T02:47 D12-31T03:51
3599|Q|Found along the way|Live harm|T12-30T19:58 S12-30T22:49 D12-30T23:50
3600|Q|3 · The AI trial|Gate: clinical|T12-30T20:01 S12-30T23:08 D12-31T01:52
3604|Q|3 · The AI trial|Gate: clinical|T12-30T20:38 S12-30T23:08 D12-31T01:54
3605|N|Found along the way|Gate: privacy|B12-30T20:57
3606|Q|Before we ship|Live harm|T12-30T21:10 S12-30T23:57 D12-31T00:59
3607|Q|Before we ship|Live harm|T12-30T21:14
3608|Q|Before we ship|Gate: clinical|T12-30T22:45 S12-30T22:46 D12-30T23:38
3609|Q|Before we ship|Gate: clinical|T12-30T22:45 S12-30T22:46 D12-31T01:50
3610|Q|Before we ship|Gate: clinical|T12-30T22:45 S12-31T01:56 D12-31T03:06
3611|N|Before we ship||T12-30T22:45 S12-31T13:04 D12-31T14:10
3615|Q|Found along the way|Live harm|T12-30T23:01 S12-31T01:56 D12-31T03:12
3617|Q|Found along the way|Live harm|T12-30T23:10 S12-31T00:05
3618|Q|Found along the way|Live harm|T12-30T23:20 S12-31T14:40 D12-31T17:18
3622|N|Found along the way||B12-30T23:43
3623|Q||Live harm|T12-30T23:46 S12-31T00:26 D12-31T02:41
3624|Q||Live harm|T12-30T23:54 S12-31T00:26 D12-31T02:43
3625|Q|Found along the way|Live harm|T12-30T23:58 S12-31T02:47 D12-31T03:52
3627|Q||Live harm|T12-31T00:04 S12-31T00:26 D12-31T02:43
3629|Q|Found along the way|Gate: clinical|T12-31T00:25 S12-31T01:56 D12-31T02:57
3630|Q|Found along the way|Gate: clinical|T12-31T00:25 S12-31T01:56 D12-31T02:58
3631|Q||Live harm|T12-31T00:28
3632|N|Found along the way||B12-31T00:28
3635|Q||Live harm|T12-31T01:07
3636|Q|Found along the way|Live harm|B12-31T01:15 S12-31T03:13 D12-31T12:12
3637|Q|Found along the way|Live harm|B12-31T01:55 S12-31T03:13 D12-31T12:12
3641|Q|Found along the way|Live harm,Gate: clinical|T12-31T02:17 S12-31T02:59 D12-31T03:55
3642|Q|Before we ship|Live harm,Gate: clinical|T12-31T02:43 S12-31T03:07 D12-31T03:42
3643|Q|Before we ship|Live harm,Gate: clinical|T12-31T02:43 S12-31T02:59 D12-31T03:37
3644|Q|Found along the way|Live harm|T12-31T02:45
3650|Q|Before we ship|Live harm,Gate: clinical|T12-31T03:20 S12-31T03:38 D12-31T04:34
3651|Q|Found along the way|Live harm|T12-31T03:26 S12-31T03:55 D12-31T13:11
3652|Q|Found along the way|Live harm|B12-31T03:28 T12-31T03:31
3653|Q|Before we ship|Live harm,Gate: clinical|T12-31T03:31 S12-31T03:44 D12-31T12:13
3658|L|Found along the way||B12-31T03:59
3659|L|Found along the way||B12-31T04:10 C12-31T13:06
3660|Q|Before we ship|Live harm|T12-31T04:13 S12-31T13:57 D12-31T15:03
3661|Q|Found along the way||B12-31T04:13
3662|L|Found along the way||B12-31T04:13 C12-31T13:06
3663|Q|Found along the way|Live harm|T12-31T04:21
3664|Q|Before we ship|Live harm|T12-31T04:42 S12-31T13:14 D12-31T14:12
3665|Q|Before we ship|Live harm,Gate: clinical|T12-31T04:55 S12-31T13:09 D12-31T14:16
3666|N|Before we ship||S12-31T12:29 D12-31T12:52
3672|Q|Found along the way|Live harm|T12-31T13:37 S12-31T14:14 D12-31T15:14
3673|Q|Found along the way|Live harm|B12-31T13:37 T12-31T13:58 S12-31T14:14 D12-31T15:15
3674|N|Found along the way||B12-31T13:48
3675|Q|Found along the way|Live harm|T12-31T13:57 S12-31T15:33 D12-31T17:36
3677|Q|Found along the way|Gate: privacy|B12-31T14:02 S12-31T15:17 D12-31T16:06
3678|Q|Before we ship|Live harm|T12-31T14:16 S12-31T15:04 D12-31T17:19
3681|Q|Before we ship|Live harm|T12-31T14:28 S12-31T15:04 D12-31T17:19
3682|Q|Found along the way|Live harm|T12-31T14:40 S12-31T15:15 D12-31T15:57
3683|Q|Found along the way|Live harm|T12-31T14:40 S12-31T15:15 D12-31T15:58
3685|Q|Found along the way|Live harm|T12-31T14:43
3686|Q|Before we ship|Live harm|T12-31T14:45 S12-31T15:04 D12-31T17:19
3689|Q|Before we ship|Live harm|T12-31T15:13
3694|Q|Found along the way|Gate: privacy|B12-31T15:38
3695|Q|Found along the way|Live harm|T12-31T15:44
3696|Q|Found along the way||B12-31T15:50
3697|Q|Before we ship|Live harm|T12-31T16:14
3698|Q|Before we ship|Live harm|T12-31T16:14
3699|N|Found along the way||B12-31T16:14
3700|Q|Found along the way||B12-31T16:27
3701|Q|Found along the way|Live harm|T12-31T17:16
`.trim().split('\n');

export const LINKS: string[] = `
3231|Q|2 · The store build: phone clips and Share to Culprit|Gate: privacy|T12-16T15:33 S12-18T03:33 D12-18T04:46
3232|N|2 · The store build: phone clips and Share to Culprit||T12-16T15:34 S12-18T03:33 D12-18T04:46
3233|L|Found along the way||B12-16T15:34
3234|N|Found along the way||B12-16T15:34
3235|N|Found along the way||B12-16T15:34 S12-18T14:28 D12-18T15:09
3236|Q|1 · Links on symptoms, meals and foods (v1)|Gate: privacy|T12-16T16:27
3237|N|Found along the way||B12-16T16:27 S12-17T16:30 D12-17T20:16
3238|N|2 · The store build: phone clips and Share to Culprit|Live harm|T12-16T16:28 D12-17T16:24
3239|Q|1 · Links on symptoms, meals and foods (v1)|Gate: privacy|T12-16T17:22 S12-16T21:11 D12-17T00:02
3240|Q|1 · Links on symptoms, meals and foods (v1)|Gate: privacy|T12-16T21:07 D12-18T03:32
3241|N|1 · Links on symptoms, meals and foods (v1)|Gate: privacy|T12-16T21:10 S12-17T16:30 D12-17T17:40
3242|N|Found along the way||B12-16T22:40 D12-18T03:48
3243|Q|1 · Links on symptoms, meals and foods (v1)|Gate: clinical|T12-16T23:11 S12-18T03:33 D12-18T05:07
3244|N|Found along the way||B12-16T23:11 S12-17T16:30 D12-17T20:01
3245|L|Found along the way||B12-16T23:16
3247|Q|Found along the way|Live harm|T12-17T01:26 S12-17T11:51 D12-17T14:13
3248|N|Found along the way||T12-17T02:47 D12-17T09:40
3249|N|Found along the way||B12-17T02:54 S12-18T03:48 C12-18T03:54
3250|Q|Found along the way|Live harm|T12-17T12:11 S12-17T13:23 D12-17T14:13
3251|Q|Before we ship||B12-17T12:11 T12-26T13:38
3252|Q|Found along the way||B12-17T12:11 S12-17T16:30 D12-17T19:26
3253|N|Found along the way||B12-17T14:43 S12-18T03:48 D12-18T05:07
3254|N|Found along the way||B12-17T14:43 S12-18T03:48 D12-18T05:07
3255|N|Found along the way||B12-17T16:40 S12-17T20:48 D12-17T21:52
3256|N|Found along the way||B12-17T16:41 S12-18T04:28 D12-18T05:50
3257|N|Found along the way||B12-17T16:47 S12-17T20:48 D12-18T03:20
3258|N|Found along the way||B12-17T16:47 S12-17T19:25 D12-17T20:38
3260|N|Found along the way|Gate: privacy|T12-17T19:34 S12-17T20:48 D12-17T22:16
3261|Q|Found along the way||B12-17T21:21 S12-18T14:28 D12-18T16:07
3262|N|Found along the way|Gate: privacy|B12-18T04:13 S12-18T14:19 D12-18T15:53
3263|L|Found along the way||B12-18T04:25 S12-18T14:28 D12-18T15:47
3264|N|Found along the way||B12-18T05:00 S12-21T16:53 D12-21T18:22
3266|Q|Found along the way||B12-18T14:41 S12-18T16:12 D12-18T21:22
3267|N|Found along the way||B12-18T14:43 C12-26T13:38
3268|Q|Found along the way|Gate: privacy|B12-18T14:50 S12-18T16:12 D12-18T21:38
3271|L|Found along the way||B12-18T16:29 S12-18T21:38 D12-19T01:53
3272|Q|Found along the way||B12-18T16:29
3273|Q|Found along the way|Gate: privacy|B12-18T16:44 S12-19T02:33 D12-21T15:19
3274|N|Found along the way||B12-18T16:44 S12-18T21:38 D12-19T02:05
3275|Q|Found along the way|Gate: privacy|B12-18T16:55 S12-19T02:33 D12-21T15:19
3276|N|Found along the way|Gate: privacy|B12-18T16:57 S12-19T00:41 D12-19T01:54
3277|N|Found along the way||B12-18T23:58 S12-19T02:47 D12-21T14:22
3278|Q|Found along the way|Live harm|T12-19T00:28 S12-19T02:04 D12-19T03:17
3279|N|Found along the way||B12-19T00:49 S12-19T02:48 D12-21T12:54
3280|N|Found along the way||B12-19T00:49
3281|Q|Found along the way||B12-19T00:55 S12-21T13:13 D12-21T13:54
3282|N|Found along the way||B12-19T01:04 S12-21T16:48 D12-21T18:22
3283|Q|Found along the way|Gate: clinical|B12-19T01:10
3284|N|Found along the way||B12-19T01:10 S12-19T02:48 D12-21T12:54
3285|Q|Found along the way|Gate: privacy|B12-19T03:05 S12-21T16:03 D12-21T16:48
3286|N|Found along the way||B12-19T03:16 S12-21T13:13 D12-21T14:13
3287|N|Found along the way|Gate: privacy|B12-19T03:16 S12-21T16:48 D12-21T18:22
3288|Q|Found along the way|Live harm|T12-21T13:24 S12-21T16:03 D12-21T16:52
3289|Q|Found along the way||B12-21T13:43
3290|Q|Found along the way|Gate: privacy|B12-21T14:34 S12-21T16:03 D12-21T16:48
3292|Q|Found along the way|Live harm|T12-21T16:22 S12-21T16:53 D12-21T18:22
3293|N|Found along the way|Live harm|T12-21T16:29 S12-21T16:48 D12-21T18:22
3294|Q|Found along the way||B12-21T16:29
3295|Q|Found along the way||B12-21T16:33
3296|Q|Found along the way||B12-21T17:04
3297|Q|Found along the way||B12-21T17:11
3298|Q|Found along the way||B12-21T17:16
3299|N|Found along the way||B12-21T17:16 C12-26T13:38
3300|Q|Found along the way|Live harm|B12-21T17:41 T12-21T17:48 S12-21T18:24 D12-21T21:17
3301|Q|Found along the way|Live harm|T12-21T18:53 S12-21T21:18 D12-21T22:30
3302|Q|Found along the way|Live harm|T12-21T18:53 S12-21T21:18 D12-21T22:30
3303|L|Found along the way||B12-21T18:53 S12-21T21:18 D12-21T22:30
3304|N|Found along the way||T12-21T21:20 S12-21T21:20 D12-21T21:49
3306|Q|Found along the way|Live harm|T12-21T22:00
3307|N|Found along the way||B12-21T22:00 C12-26T13:38
3308|N|Found along the way||B12-21T22:00 C12-26T13:38
3373|Q|Found along the way|Live harm,Gate: clinical|T12-24T18:39
3374|N|Found along the way||T12-24T18:39
`.trim().split('\n');
