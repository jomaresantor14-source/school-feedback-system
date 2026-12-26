# Mutation Check

| # | Change | Failing tests | Screenshot |
|---|---|---|---|
| M1 | Minimum details length changed from 5 to 3 | details with 4 characters; rejects short details with 422 | ![M1](m1.png) |
| M2 | ownsFeedback always returns true | staff from another department cannot open it | ![M2](m2.png) |
| M3 | Removed requireRole('admin') from /feedback/admin | a student is refused the admin page with 403 | ![M3](m3.png) |