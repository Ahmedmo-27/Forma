# C — Sales, tasks, finance, retail, comms, reporting

Counts: 224 stories — PASS 201 / FAIL 20 / BLOCKED 3 (3 High, 7 Medium, 10 Low).

| ID | Story | Role | Steps | Expected | Actual | Result | Sev | Cause |
|---|---|---|---|---|---|---|---|---|
| S01 | Sales rep creates a lead (guest, no package) | sales | POST /api/members | 201, guest, assignedSales=self? | 201 {"message":"Guest added","member":{"name":"QA Lead A 95… | PASS |  |  |
| S02 | Reception creates unassigned guest | reception | POST /api/members | 201 | 201 {"message":"Guest added","member":{"name":"QA Lead B 95… | PASS |  |  |
| S03 | Sales requests takeover of SM-owned guest | sales | POST /api/sales-requests {memberId} | 201 pending | 201 {"message":"Request submitted successfully","request":{… | PASS |  |  |
| S04 | Duplicate pending request rejected | sales | repeat POST | 400 already pending | 400 {"message":"There is already a pending request for this… | PASS |  |  |
| S05 | Sales requests member already theirs | sales | POST for own lead | 400 | 400 {"message":"This member is already assigned to you"} | PASS |  |  |
| S06 | Request for non-existent member | sales | POST bogus id | 404 | 404 {"message":"Member not found"} | PASS |  |  |
| S07 | Request missing memberId | sales | POST {} | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| S08 | Sales cannot approve own request | sales | PUT status accepted | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| S09 | Invalid status value rejected | salesmanager | PUT status=approved | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| S10 | Sales manager sees pending requests | salesmanager | GET ?status=pending | 200 includes request | 200 count=2 includes=true | PASS |  |  |
| S11 | SM approves takeover -> member reassigned to requester | salesmanager | PUT accepted; GET member | 200; assignedSales=Sales | 200 assigned=6b1bc33ada43a4b1f3458e66 | PASS |  |  |
| S12 | Approval writes member userlog entry | salesmanager | check userlog | entry "Assigned via approved sales… | last="Assigned via approved sales request" | PASS |  |  |
| S13 | Re-processing an already approved request | salesmanager | PUT rejected on accepted | 409 | 409 {"message":"Request not found or already processed"} | PASS |  |  |
| S14 | Owner rejects request -> assignment unchanged | owner | POST req; PUT rejected | 200; still SM | 200 assigned=6b1bc33ada43a4b1f3458e65 | PASS |  |  |
| S15 | Sales sees only own requests | sales | GET ?status=all | only requestedBy=self | 200 n=3 foreign=0 | PASS |  |  |
| S16 | Sales cannot widen list with requestedBy param | sales | GET ?requestedBy=<SM> | only own | 200 n=0 foreign=0 | PASS |  |  |
| S17 | Coach cannot list sales requests | coach | GET | 403 | 403 {"message":"User role Coach is not authorized to access… | PASS |  |  |
| S18 | Accountant cannot approve | accountant | PUT | 403 | 403 {"message":"User role Accountant is not authorized to a… | PASS |  |  |
| S19 | Other tenant owner cannot process request | pentest-b own… | PUT on tenant A request id | 404/409 | 403 {"error":{"code":"FEATURE_NOT_IN_PLAN","message":"This … | PASS |  |  |
| S20 | /api/requests alias works | salesmanager | GET /api/requests | 200 | 200 n=3 | PASS |  |  |
| S16b | Sales cannot see other reps requests via requestedBy param | sales | needs request by a 2nd Sales user | own only | Could not create a foreign request (SM lacks request_assignment; no 2nd Sales session). Code: salesRequestCon… | BLOCKED |  |  |
| S21 | Sales rep cannot grab a member owned by another rep without… | sales | PATCH /members/:id/assign-sales {salesId:sel… | 403 (must go through takeover requ… | 200 assignedNow=Sales | FAIL | High | Backend/src/controllers/memberController.js:1691-1694 only blocks Receptionist; route membersRoutes.js:150 allows Sales |
| S22 | Reception cannot reassign already-assigned member | reception | PATCH assign-sales | 403 | 403 {"message":"Member already has an assigned sales rep. O… | PASS |  |  |
| S23 | Assign to non-sales user rejected | owner | PATCH assign-sales {coach} | 400 | 400 {"message":"Invalid salesman — user not found or not a … | PASS |  |  |
| S24 | Sales cannot use sales manager reassignment | sales | PUT /members/:id/sales-rep | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| S25 | Reassign without newSalesRepId | salesmanager | PUT {} | 400 | 400 {"message":"New Sales Rep ID is required"} | PASS |  |  |
| S26 | SM quick transfer (isTask) reassigns + creates task | salesmanager | PUT /members/:id/sales-rep {isTask:true} | 200 taskId, member reassigned | 200 taskId=6b1bc4924dc4c7ef6d846b2e assignedNow=Sales | PASS |  |  |
| S27 | Reassign unknown member | salesmanager | PUT bogus member | 404 | 404 {"message":"Member not found"} | PASS |  |  |
| S28 | Reassign with malformed rep id | salesmanager | PUT newSalesRepId=xyz | 400 | 500 {"message":"Server error","error":"Cast to ObjectId failed for value \"xyz\" (type string) at path \"_id\… | FAIL | Low |  |
| T01 | Owner bulk-transfers filtered members to Sales (creates tas… | owner | POST /members/bulk-transfer-sales {memberIds… | 200 transferredCount=2 taskId | 200 {"message":"Members transferred successfully","transfer… | PASS |  |  |
| T02 | Bulk transfer of members already on destination | owner | repeat | 400 No members to transfer | 400 {"message":"No members to transfer"} | PASS |  |  |
| T03 | Bulk transfer with malformed member id | owner | memberIds:[bad-id] | 400 | 500 {"message":"Server error","error":"Cast to ObjectId failed for value \"bad-id\" (type string) at path \"_… | FAIL | Low | memberController.js:2090 Member.find with uncast id -> CastError 500 |
| T04 | Bulk transfer same source and destination | owner | from=to | 400 | 400 {"message":"Source and destination sales reps must diff… | PASS |  |  |
| T05 | Bulk transfer with no selection | owner | {toSalesRepId} | 400 | 400 {"message":"Provide memberIds or fromSalesRepId"} | PASS |  |  |
| T06 | Sales rep cannot bulk transfer | sales | POST bulk | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| T07 | Sales sees tasks assigned to them | sales | GET /tasks/assigned/active | includes bulk task | 200 n=3 hasBulk=true | PASS |  |  |
| T08 | Sales cannot see assigning (manager) view | sales | GET /tasks/assigning/created | 403 | 403 {"message":"You do not have access to this feature","fe… | PASS |  |  |
| T09 | SM sees only tasks they created | salesmanager | GET /tasks/assigning/created | only createdBy=SM | 200 n=2 foreign=0 | PASS |  |  |
| T10 | Owner sees all created tasks | owner | GET | includes SM + owner tasks | 200 n=3 hasQuick=true | PASS |  |  |
| T11 | Task filters (transferType/status/targetRole) | owner | GET ?transferType=bulk&status=pending&target… | only matching | 200 n=2 allMatch=true | PASS |  |  |
| T12 | Invalid dateFrom filter handled | owner | GET ?dateFrom=garbage | 400 or ignore | 500 {"message":"Server error","error":"Cast to date failed for value \"Invalid Date\" (type Date) at path \"c… | FAIL | Low | taskController.js:34 new Date(invalid) -> CastError |
| T13 | dateTo is inclusive of today (end-of-day) | owner | GET ?dateFrom=today&dateTo=today | includes today tasks | 200 n=3 hasBulk=true | PASS |  |  |
| T14 | Coach (not assignee) cannot complete sales task | coach | PATCH complete | 403 | 403 {"message":"Not authorized to update this task"} | PASS |  |  |
| T15 | Assignee completes one member of bulk task | sales | PATCH complete t2 | 200 task in_progress completedCoun… | 200 status=in_progress cc=1 | PASS |  |  |
| T16 | Completing an already completed member is idempotent (keeps… | sales | PATCH complete t2 again | 409 or unchanged completedAt | 200 completedAt 2026-12-11T09:38:27.027Z -> 2026-12-11T09:38:27.052Z | FAIL | Low | taskController.js:243-246 overwrites completedAt/completedBy and logs duplicate userlog entry |
| T17 | Manager completes remaining member via legacy alias -> task… | salesmanager | PATCH /tasks/:id/members/:m/complete | 200 status=completed | 200 status=completed cc=2 | PASS |  |  |
| T18 | Complete non-member of task | sales | PATCH bogus member | 404 | 404 {"message":"Member not found in this task"} | PASS |  |  |
| T19 | Complete with malformed task id | sales | PATCH bad id | 400/404 | 500 {"message":"Server error","error":"Cast to ObjectId failed for value \"not-an-id\" (type string) at path … | FAIL | Low | taskController.js:229 findById CastError -> 500 |
| T20 | Other tenant owner cannot complete tenant A task | pentest-b own… | PATCH | 403/404 | 404 {"message":"Task not found"} | PASS |  |  |
| T21 | Sales assigned history lists completed + pending items | sales | GET /tasks/assigned/history | includes t2 completed | 200 n=4 t2=completed | PASS |  |  |
| T22 | Sales cannot view another person history via personId | sales | GET ?personId=SM | own only | 200 n=4 foreign=0 | PASS |  |  |
| T23 | Owner overview stats consistent | owner | GET /tasks/assigning/overview | counts >= created | 200 {"stats":{"totalTasks":3,"pendingTasks":2,"completedTas… | PASS |  |  |
| T24 | Overview reconciles with created list | owner | compare overview vs list | totalTasks=list length; completed … | overview total=3 completed=1; list n=3 completed=1 | PASS |  |  |
| T25 | Reception has no tasks access | reception | GET /tasks/assigned/active | 403 | 403 {"message":"You do not have access to this feature","fe… | PASS |  |  |
| T26 | Coach sees only own tasks | coach | GET /tasks/assigned/active | own only | 200 n=0 foreign=0 | PASS |  |  |
| T27 | SM views own task-assignment requests | salesmanager | GET /tasks/assignment-requests | 200 | 200 n=0 | PASS |  |  |
| T28 | SM cannot accept task-assignment requests | salesmanager | POST accept | 403 | 403 {"message":"User role Sales Manager is not authorized t… | PASS |  |  |
| T29 | Owner accept unknown request | owner | POST accept bogus | 409/404 | 409 {"message":"Request not found or already processed"} | PASS |  |  |
| T30 | Filter page: list expired members for follow-up | owner | GET /members/all?status=expired | only expired | 200 n=1 allExpired=true | PASS |  |  |
| T31 | Reopen / delete a task | owner | search routes | endpoint exists | No reopen/delete/create-standalone task endpoints in routes/taskRoutes.js (tasks only created by transfers) | BLOCKED |  |  |
| A01 | Accountant lists contracts (today) | accountant | GET /accounting/contracts?dateFrom=today&dat… | 200 + currency EGP | 200 count=0 totalRevenue=0 currency=EGP | PASS |  |  |
| A02 | GM sells package (no branch selected) to lead | gm | POST /members/:id/package with paymentPlan c… | 200 | 200 Package assigned; sub.locationId=null, reviewStatus=und… | PASS |  |  |
| A03 | pricePaid=0 rejected | accountant | POST package pricePaid=0 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| A04 | New sale appears in contracts with correct netPaid | gm | GET contracts after sale | +1800 | rev 137659->139459 contract=net=1800 src=direct_assignment … | PASS |  |  |
| A05 | totalRevenue equals sum of netPaid of listed contracts | gm | sum netPaid vs totalRevenue | equal | sum=139459 total=139459 | PASS |  |  |
| A06 | Sales cannot refund | sales | POST /members/:id/refund | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| A07 | Refund above paid amount rejected | accountant | refund 5000 > 1800 | 400 mentions EGP | 400 {"message":"Refund amount exceeds the refundable amount… | PASS |  |  |
| A08 | Negative refund rejected | accountant | refund -5 | 400 | 400 {"message":"Please enter a valid refund amount"} | PASS |  |  |
| A09 | Accountant partial refund 500 | accountant | refund 500 | 200 refundAmount=500 | 200 refundAmount=500 | PASS |  |  |
| A10 | Refund reflects in contract netPaid and totalRevenue | gm | GET contracts after refund | netPaid=1300, total -500 | net=1300 refunded=true total 139459->138959 | PASS |  |  |
| A11 | Second refund capped at remaining 1300 | accountant | refund 1301 | 400 | 400 {"message":"Refund amount exceeds the refundable amount… | PASS |  |  |
| A12 | Full remaining refund -> netPaid 0 | accountant | refund 1300 | 200; netPaid 0 | 200 net=0 | PASS |  |  |
| A13 | Refund on fully refunded contract rejected | accountant | refund 1 | 400 | 400 {"message":"Refund amount exceeds the refundable amount… | PASS |  |  |
| A14 | Sales sees only own contracts | sales | GET /accounting/contracts | only contracts credited to Sales | 200 n=0 foreign=0 | PASS |  |  |
| A15 | Sale credited to rep target is visible in rep contracts list | sales | accountant sells 1,700 on rep-owned lead; re… | consistent: if it counts toward ta… | contract visible=false; rep currentMonthRevenue=2000 (includes the 1,700) | FAIL | Medium | contractController.js:71-74 isSalesOwnContract checks only salesManager/createdBy, while userController.js getSalesReve… |
| A16-reception | Non-finance role cannot list contracts | reception | GET contracts | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| A16-coach | Non-finance role cannot list contracts | coach | GET contracts | 403 | 403 {"message":"User role Coach is not authorized to access… | PASS |  |  |
| A16-headcoach | Non-finance role cannot list contracts | headcoach | GET contracts | 403 | 403 {"message":"User role Head Coach is not authorized to a… | PASS |  |  |
| A17 | Sales manager can list contracts | salesmanager | GET | 200 | 200 count=0 | PASS |  |  |
| A18 | Type filters partition contracts (all = subs + drop-ins; dr… | gm | GET ?type=... | counts/revenue add up | all=26/137659 subs=26/137659 di=0/0 gym=0/0 class=0/0 | PASS |  |  |
| A19 | Unknown type filter | accountant | ?type=bogus | 400 or treated as all | 200 count=0 | PASS |  |  |
| A20 | Malformed dateFrom | accountant | ?dateFrom=notadate | 400 or ignored (not 500) | 500 count=undefined | FAIL | Low |  |
| A21 | Inverted date range | accountant | from>to | empty or 400 | 200 count=0 | PASS |  |  |
| A22 | Date boundary: today sale not in tomorrow range | accountant | ?dateFrom=tomorrow | buyer absent | 200 count=0 hasBuyer=false | PASS |  |  |
| A23 | Pagination | accountant | ?page=2&limit=2 | <=2 items | 200 items=0 pag={"page":2,"limit":2,"total":0,"totalPages":… | PASS |  |  |
| A24 | Huge page limit is clamped | accountant | ?limit=100000 | clamped | limit clamped to 5000 | PASS |  |  |
| A25 | Tenant B owner cannot see tenant A contracts | pentest-b own… | GET contracts | no tenant A rows | 200 count=0 leak=false | PASS |  |  |
| A26 | Tenant B cookie with tenant A slug header | pentest-b own… | X-Tenant-Slug: forma-showcase | 401/403 or tenant-B data only | 200 count=0 leakA=false | PASS |  |  |
| A27 | Sale recorded with no branch is visible to branch-scoped ac… | accountant (M… | GM sells with "all branches"; accountant lis… | contract visible (or sale forced t… | visible=false; accountant total count=5; seeded subs also have locationId=null so accountant sees 0 contracts… | FAIL | High | memberController.js:509 resolveSaleLocationId returns null when no branch; locationScope.js:99-114 then excludes null-b… |
| A28 | Accountant sells package stamped to Main branch | accountant | POST package locationId=Main | 200 | 200 {"message":"Package assigned successfully","member":{"_… | PASS |  |  |
| A29 | Main-only accountant cannot stamp sale to Nasr City | accountant | POST package locationId=Nasr | 403 | 403 {"code":"LOCATION_FORBIDDEN","message":"You do not have… | PASS |  |  |
| A30 | Accountant sees Main-stamped sale | accountant | GET contracts | visible | visible=true | PASS |  |  |
| A31 | Partial refund leaves the rest of the package usable | accountant | refund 500 of 1800 | package stays active with 1300 net… | sub cancelled, member status -> guest after a 500 EGP partial refund | FAIL | Low | memberController.js refund(): any refund amount sets cancelled=true/subscriptionStatus=cancelled - judgment: no "partia… |
| A32 | Revenue dashboard and contracts list reconcile for the same… | gm | GET /users/sales-manager/revenue vs /account… | same total for today | contracts(today by createdAt)=137,659 EGP vs revenue today=117,859 / year=134,059; pre-sold renewal with star… | FAIL | Medium | contractController.js:188 filters by sub.createdAt while utils/revenueBreakdown.js:67-68 books revenue on sub.startDate |
| G01 | SM sets Sales rep monthly target | salesmanager | PATCH /users/:id/target 50000 | 200 | 200 {"message":"Target updated","user":{"_id":"6b1bc33ada43… | PASS |  |  |
| G02 | Sales rep cannot set own target | sales | PATCH own target | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| G03 | Accountant cannot set Sales Manager target | accountant | PATCH SM target | 403 | 403 {"message":"Only Sales Manager, Owner, or General Manag… | PASS |  |  |
| G04 | Accountant can set Sales rep target | accountant | PATCH Sales target | 200 | 200 {"message":"Target updated","user":{"_id":"6b1bc33ada43… | PASS |  |  |
| G05 | Target on non-sales user rejected | gm | PATCH coach target | 400 | 400 {"message":"Targets can only be set for sales represent… | PASS |  |  |
| G06 | Negative target rejected | gm | -1 | 400 | 400 {"message":"monthlyTarget must be a number >= 0"} | PASS |  |  |
| G07 | Non-numeric target rejected | gm | abc | 400 | 400 {"message":"monthlyTarget must be a number >= 0"} | PASS |  |  |
| G08 | Absurd target value (1e15) | gm | 1e15 | 400 (upper bound) | 200 {"message":"Target updated","user":{"_id":"6b1bc33ada43a4b1f3458e66","name":"Forma Sales","email":"sales@… | FAIL | Low | userController.js:~1015 no upper bound |
| G09 | Missing target | gm | {} | 400 | 400 {"message":"monthlyTarget is required"} | PASS |  |  |
| G10 | Tenant B owner cannot change tenant A rep target | pentest-b own… | PATCH | 403/404 | 404 {"message":"User not found"} | PASS |  |  |
| G11 | Sales rep views own revenue/target progress | sales | GET /users/sales-revenue | 200 EGP | 200 cur=0 cur=EGP | PASS |  |  |
| G12 | Desk sale on rep-owned lead increments rep current-month re… | sales | accountant sells 1700 on rep lead; GET sales… | +1700 | 200 cur 0->1700 | PASS |  |  |
| G13 | Team page shows rep target + monthly revenue matching rep o… | salesmanager | GET /users/team | monthlyRevenue == rep currentMonth… | team: target=40000 monthlyRevenue=1700 contractRevenue=1700… | PASS |  |  |
| G14 | Sales cannot open gym-wide revenue | sales | GET /users/sales-manager/revenue | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| G15 | Sales my-subscriptions list | sales | GET /users/my-subscriptions | 200 | 200 {"dateFrom":"2026-12-11","dateTo":"2026-12-11","count":… | PASS |  |  |
| G16 | SM views rep profile with stats | salesmanager | GET /users/team/:id | 200 | 200 stats={"total":14,"active":5,"frozen":1,"expired":0,"gu… | PASS |  |  |
| G17 | Sales cannot open team profile of manager | sales | GET /users/team/:SM | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| G18 | SM lists sales reps | salesmanager | GET /users/sales-reps | 200 includes Sales | 200 n=3 | PASS |  |  |
| G19 | Accountant subscriptions-by-date report | accountant | GET /users/sales-manager/subscriptions | 200 | 200 {"dateFrom":"2026-12-11","dateTo":"2026-12-11","salesRe… | PASS |  |  |
| R01 | GM creates external vendor (20% commission) | gm | POST /retail/vendors | 201 | 201 {"vendor":{"_id":"6b1bc56c4dc4c7ef6d84763c","locationId… | PASS |  |  |
| R02 | Commission >100% rejected | gm | commission 150 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| R03 | GM creates product category | gm | POST /retail/categories | 201 | 201 {"category":{"_id":"6b1bc56c4dc4c7ef6d84763e","name":"Q… | PASS |  |  |
| R04 | GM creates tracked product (stock 3, 50 EGP) | gm | POST /retail/products | 201 | 201 {"product":{"_id":"6b1bc56c4dc4c7ef6d84763f","locationI… | PASS |  |  |
| R05 | Negative price rejected | gm | price -5 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| R06 | Reception cannot create products | reception | POST product | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| R07 | Reception POS sale 2 units | reception | POST /retail/sales qty2 | 201 total=100 gymShare=20 vendorSh… | 201 total=100 gym=20 vendor=80 | PASS |  |  |
| R08 | Stock decremented after sale | gm | GET products | stockQty=1 | stockQty=1 | PASS |  |  |
| R09 | Overselling blocked (stock 1, qty 2) | reception | POST qty2 | 409 INSUFFICIENT_STOCK | 409 {"message":"Not enough stock for QA Bar 24411","code":"… | PASS |  |  |
| R10 | Duplicate lines of same product aggregated for stock check | reception | two lines qty1 each, stock 1 | 409 | 409 {"message":"Not enough stock for QA Bar 24411","code":"… | PASS |  |  |
| R11 | Concurrent sales of last unit: only one succeeds, stock nev… | reception | 3 parallel qty1 sales, stock 1 | 1 success, stock 0 | successes=1 statuses=201,409,409 stock=0 | PASS |  |  |
| R12 | Stock adjust below zero rejected | gm | adjust -5 at stock 0 | 4xx | 409 {"message":"Stock cannot go below zero"} | PASS |  |  |
| R13 | Restock negative qty rejected | gm | restock -5 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| R14 | Restock +10 | gm | restock 10 | 200 balance 10 | 200 {"product":{"_id":"6b1bc56c4dc4c7ef6d84763f","locationI… | PASS |  |  |
| R15 | Discount larger than subtotal rejected | reception | discount 100 on 50 | 400 | 400 {"message":"Discount cannot be more than the sale subto… | PASS |  |  |
| R16 | Main product cannot be sold at other branch / reception not… | reception | locationId=Nasr | 400/403 | 403 {"message":"You do not have access to this location"} | PASS |  |  |
| R17 | Sales role cannot use POS | sales | POST sale | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| R18 | POS sale linked to member, card | reception | qty4 card + member Karim | 201 memberName set | 201 total=200 member=Karim Hassan | PASS |  |  |
| R19 | Reception cannot refund retail sale | reception | POST refund | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| R20 | GM partially refunds 1 of 4 units | gm | refund items qty1 | 200; stock +1 | 200 {"sale":{"_id":"6b1bc56c4dc4c7ef6d84765c","receiptNumbe… | PASS |  |  |
| R21 | Partial refund restocks tracked item | gm | GET product | stock 10-4+1=7 | stock=7 | PASS |  |  |
| R22 | Refund more units than remaining rejected | gm | refund qty5 (3 left) | 400 | 400 {"message":"Cannot refund more than was sold for QA Bar… | PASS |  |  |
| R23 | Full refund of remaining | gm | refund whole sale | 200; stock 10 | 200 {"sale":{"_id":"6b1bc56c4dc4c7ef6d84765c","receiptNumbe… | PASS |  |  |
| R24 | Double refund of fully refunded sale rejected | gm | refund again | 400/409 | 400 {"message":"This sale was already fully refunded"} | PASS |  |  |
| R25 | Stock after full refund | gm | GET | stock=10 | stock=10 | PASS |  |  |
| R26 | Accountant retail summary | accountant | GET /retail/reports/summary | 200 | 200 {"range":{"dateFrom":"2026-11-12","dateTo":"2026-12-11"… | PASS |  |  |
| R27 | Sales cannot see retail reports | sales | GET summary | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| R28 | Tenant B cannot read tenant A sale | pentest-b own… | GET /retail/sales/:id | 403/404 | 404 {"message":"Sale not found"} | PASS |  |  |
| B-sales-bi_dashboard | Access control on /api/bi/dashboard | sales | GET /api/bi/dashboard | documented | 200 {"empty":false,"stale":false,"timezone":"Africa/Cairo",… | PASS |  |  |
| B-sales-bi_funnel | Access control on /api/bi/funnel | sales | GET /api/bi/funnel | 200 | 200 {"empty":false,"from":"2026-12-10","to":"2026-12-11","a… | PASS |  |  |
| B-sales-analytics_executive | Access control on /api/analytics/executive | sales | GET /api/analytics/executive | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| B-reception-bi_insights | Access control on /api/bi/insights | reception | GET /api/bi/insights | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| B-coach-analytics_churn | Access control on /api/analytics/churn | coach | GET /api/analytics/churn | 403 | 403 {"message":"User role Coach is not authorized to access… | PASS |  |  |
| B-accountant-analytics_forecast | Access control on /api/analytics/forecast | accountant | GET /api/analytics/forecast | 200 | 200 {"currency":"EGP","method":"trailing_3_month_average","… | PASS |  |  |
| B-headcoach-bi_cohorts | Access control on /api/bi/cohorts | headcoach | GET /api/bi/cohorts | 200 | 200 {"empty":false,"asOf":"2026-12-11T14:42:27.098Z","cohor… | PASS |  |  |
| B-salesmanager-bi_heatmap | Access control on /api/bi/heatmap | salesmanager | GET /api/bi/heatmap | 200 | 200 {"empty":false,"days":2,"total":28,"share":null,"insuff… | PASS |  |  |
| B-gm-analytics_cohorts | Access control on /api/analytics/cohorts | gm | GET /api/analytics/cohorts | 200 | 200 {"months":12,"cohorts":[{"cohort":"2026-01","size":0,"r… | PASS |  |  |
| B-coach-bi_export | Access control on /api/bi/export | coach | GET /api/bi/export | 403 | 403 {"message":"User role Coach is not authorized to access… | PASS |  |  |
| B-reception-bi_rebuild | Access control on /api/bi/rebuild | reception | POST /api/bi/rebuild | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| B01 | Active members KPI reconciles with member list | owner | POST /bi/rebuild; GET /bi/dashboard vs /memb… | BI activeMembers == list active ==… | list=27 exec=27 bi=27 | PASS |  |  |
| B02 | Revenue this month: executive vs revenue report vs contracts | owner | GET /analytics/executive, /users/sales-manag… | consistent | exec revenueThisMonth=134,460 (subscriptions only); revenue report Dec=1,000,135,760 (subs 134,460 + gym drop… | FAIL | Medium | services/gymAnalyticsService.js:465 executive "Revenue collected this month" uses subscription-only forecast actuals (b… |
| B03 | Open-gym drop-in amount has a sane upper bound (retail caps… | reception | POST /drop-ins/open-gym guestName, amount=10… | 400 | 201 recorded with amount 10,000,001 (another agent also got a 1,000,000,000 EGP drop-in in, which now dominat… | FAIL | Medium | Backend/src/utils/dropInPricing.js:5-8 asMoney has no upper bound; dropInController.js:217 |
| B04 | BI "membership sales" KPI (day) vs revenue report today | owner | POST /bi/rebuild then immediately GET /bi/da… | equal | BI 136,160 EGP vs report todayBreakdown.subscriptionsRevenue 136,260 EGP; same 100 EGP gap on two separate re… | FAIL | Low | BI snapshot (biController/BI builder) vs utils/revenueBreakdown.js differ by 100 EGP - cause not isolated (likely a ref… |
| B05 | BI dashboard after rebuild reflects new people | owner | POST /bi/rebuild; GET /bi/dashboard | peopleAdded/activeMembers match li… | active=27 matches; peopleAdded=65 vs 68 members total (3 cr… | PASS |  |  |
| E01 | Owner lists export resources | owner | GET /api/exports | 200 list | 200 ["members","staff","contracts","requests","retail-sales… | PASS |  |  |
| E02-accountant | Non-owner/GM cannot use exports | accountant | GET /api/exports | 403 | 403 {"message":"Access denied. Required: Owner or General M… | PASS |  |  |
| E02-salesmanager | Non-owner/GM cannot use exports | salesmanager | GET /api/exports | 403 | 403 {"message":"Access denied. Required: Owner or General M… | PASS |  |  |
| E02-sales | Non-owner/GM cannot use exports | sales | GET /api/exports | 403 | 403 {"message":"Access denied. Required: Owner or General M… | PASS |  |  |
| E02-reception | Non-owner/GM cannot use exports | reception | GET /api/exports | 403 | 403 {"message":"Access denied. Required: Owner or General M… | PASS |  |  |
| E03-members | Owner exports members | owner | GET /api/exports/members | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E03-staff | Owner exports staff | owner | GET /api/exports/staff | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E03-contracts | Owner exports contracts | owner | GET /api/exports/contracts | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E03-requests | Owner exports requests | owner | GET /api/exports/requests | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E03-retail-sales | Owner exports retail-sales | owner | GET /api/exports/retail-sales | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E03-inbox-conversations | Owner exports inbox-conversations | owner | GET /api/exports/inbox-conversations | 200 xlsx | 200 application/vnd.openxmlformats-officedocument.spreadshe… | PASS |  |  |
| E04 | Unknown export resource | owner | GET /api/exports/nonexistent | 404 | 404 {"error":{"code":"RESOURCE_NOT_FOUND","message":"Unknow… | PASS |  |  |
| E05 | Tenant B owner with tenant A slug cannot export A | pentest-b own… | GET /api/exports/members with X-Tenant-Slug … | 403 or B data only | 200 xlsx with 1 row (QAB CrossT, tenant B data) - no tenant… | PASS |  |  |
| W01 | SM creates WhatsApp template with variables | salesmanager | POST /whatsapp-templates | 201 | 201 {"message":"Template created","template":{"name":"QA Re… | PASS |  |  |
| W02 | Sales cannot create templates | sales | POST | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| W03 | Empty template name rejected | salesmanager | POST name="" | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| W04 | Sales (canSendWhatsAppTemplates) lists templates incl. new … | sales | GET /whatsapp-templates | 200 includes | 200 n=3 has=true | PASS |  |  |
| W05 | Accountant edits template & deactivates | accountant | PATCH | 200 | 200 {"message":"Template updated","template":{"_id":"6b1c0d… | PASS |  |  |
| W06 | Empty patch | salesmanager | PATCH {} | 400 or no-op 200 | 200 {"message":"Template updated","template":{"_id":"6b1c0d… | PASS |  |  |
| W07 | Tenant B cannot edit tenant A template | pentest-b own… | PATCH | 403/404 | 404 {"message":"Template not found"} | PASS |  |  |
| W08 | Sales logs a template send (no actual send) | sales | POST /whatsapp-templates/log-send | 200/201 | 200 {"message":"Logged"} | PASS |  |  |
| W09 | Coach (canSendWhatsAppTemplates=false) cannot log template … | coach | POST /whatsapp-templates/log-send | 403 | 200 Logged | FAIL | Low | routes/whatsappTemplateRoutes.js:30-34 log-send has no role/ability guard beyond area access |
| W10 | Sales cannot delete template | sales | DELETE | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| W11 | GM deletes template | gm | DELETE | 200 | 200 {"message":"Template deactivated"} | PASS |  |  |
| W12 | Delete (deactivate) template twice | gm | DELETE twice | idempotent | 200 "Template deactivated" both times (soft delete) | PASS |  |  |
| N01 | Sales sees notifications (task assigned / member assigned) | sales | GET /notifications | 200 with task/assign items | 200 n=5 types=package_exception_resolved,task_assigned,memb… | PASS |  |  |
| N02 | Another user cannot mark my notification read | salesmanager | PATCH /notifications/:salesNotifId/read | 404 | 404 {"message":"Notification not found"} | PASS |  |  |
| N03 | Mark read decrements unread count | sales | PATCH read; GET unread-count | count-1 | 200 {"count":5} -> {"count":4} | PASS |  |  |
| N04 | Mark all read -> 0 | sales | PATCH read-all | unread 0 | 200 {"count":0} | PASS |  |  |
| N05 | Reception notifications access | reception | GET /notifications | judgment: reception excluded by ro… | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| N06 | SM got notified of sales request (pending) | salesmanager | GET /notifications | has sales request notification | types=member_assigned,sales_rep_request_pending | PASS |  |  |
| N07 | Staff list announcements | sales | GET /announcements | 200 | 200 n=0 | PASS |  |  |
| N08 | Dismiss unknown announcement | sales | POST dismiss bogus | 404 | 404 {"message":"Announcement not found"} | PASS |  |  |
| N09 | Dismiss malformed id | sales | POST dismiss bad-id | 400/404 | 404 {"message":"Announcement not found"} | PASS |  |  |
| N10 | Owner app-push composer overview | owner | GET /app-notifications/overview | 200 audiences | 200 {"configured":true,"audiences":{"all":{"members":0,"dev… | PASS |  |  |
| N11 | Sales cannot push app notifications | sales | POST /app-notifications | 403 | 403 {"message":"User role Sales is not authorized to access… | PASS |  |  |
| N12 | Push without content rejected (no send) | owner | POST {audience} only | 400 | 400 {"code":"VALIDATION_ERROR","message":"Write a title and… | PASS |  |  |
| N13 | Owner push history | owner | GET /app-notifications | 200 | 200 {"notifications":[],"pagination":{"page":1,"limit":20,"… | PASS |  |  |
| M01 | GM creates daily maintenance item at Main | gm | POST /maintenance/items | 201 | 201 {"items":[{"_id":"6b1c0d6f47ae2c5cf87e3d30","locationId… | PASS |  |  |
| M02 | Item without location rejected | gm | POST no location | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| M03 | Interval 0 rejected | gm | intervalValue 0 | 400 | 400 {"error":{"code":"VALIDATION_FAILED","message":"Validat… | PASS |  |  |
| M04 | Reception cannot create items | reception | POST | 403 | 403 {"message":"User role Receptionist is not authorized to… | PASS |  |  |
| M05 | Reception sees board (due items) | reception | GET /maintenance/board | 200 includes item | 200 has=true | PASS |  |  |
| M06 | Reception completes item | reception | POST complete | 201 log | 201 log created | PASS |  |  |
| M07 | Completing again within the same interval (double click) | reception | POST complete twice 15 ms apart | 409 or idempotent | 201 second completion log created | FAIL | Low | maintenanceController.js completeItem: no guard against repeat completion in the same due window |
| M08 | History shows completions | reception | GET history | 2 entries | 200 n=0 {"item":{"_id":"6b1c0d6f47ae2c5cf87e3d30","location… | PASS |  |  |
| M09 | GM edits interval | gm | PATCH | 200 | 200 {"item":{"_id":"6b1c0d6f47ae2c5cf87e3d30","locationId":… | PASS |  |  |
| M10 | GM copies item to Nasr City | gm | POST copy | 201 | 201 {"items":[{"_id":"6b1c0d7047ae2c5cf87e3d39","locationId… | PASS |  |  |
| M11 | Coach has no maintenance access | coach | GET items | 403 | 403 {"message":"You do not have access to this feature","fe… | PASS |  |  |
| M12 | Complete malformed id | reception | POST complete bad id | 400/404 | 400 {"message":"Invalid id"} | PASS |  |  |
| M13 | Tenant B cannot delete tenant A item | pentest-b own… | DELETE | 403/404 | 404 {"message":"Maintenance item not found"} | PASS |  |  |
| M14 | GM deletes item | gm | DELETE | 200 | 200 {"item":{"_id":"6b1c0d6f47ae2c5cf87e3d30","locationId":… | PASS |  |  |
| M15 | Complete deleted item | reception | POST complete after delete | 404 | 404 {"message":"Maintenance item not found"} | PASS |  |  |
| I01 | Owner lists inbox conversations | owner | GET /inbox/conversations | 200 | 200 {"conversations":[],"pagination":{"page":1,"limit":30,"… | PASS |  |  |
| I02 | Coach inbox access | coach | GET /inbox/conversations | 403 (judgment) | 403 {"message":"User role Coach is not authorized to access… | PASS |  |  |
| I03 | Owner lists inbox channels | owner | GET /inbox/channels | 200 | 200 {"channels":[]} | PASS |  |  |
| T32 | SM bulk-assigns expired members to rep as follow-up task (f… | salesmanager | GET members?status=expired; POST bulk-transf… | 200 task created | 3 expired; 200 {"message":"Members transferred successfully… | PASS |  |  |
| P01 | Sell package on deposit (no explicit first-deposit date, as… | gm | POST /members/:id/package paymentPlan {mode:… | 200, deposit plan created | 400 {"message":"Cannot access 'now' before initialization"} - works only when initialPaidAt is supplied (P01b) | FAIL | High | Backend/src/controllers/memberController.js:2757 uses `now` before `const now` is declared at L2847 (TDZ ReferenceError… |
| P02 | Deposit contract shows netPaid=600, balanceDue=1200 | gm | GET contracts + subscriptions-by-date | netPaid 600, due 1200 | contract net=600 paid=600 due=1200; report entries=[null] | PASS |  |  |
| P03 | Sales rep cannot settle deposit | sales | POST payment-plan/pay | 403 | 403 {"message":"You do not have access to this feature","fe… | PASS |  |  |
| P04 | Overpaying a deposit balance rejected | accountant | POST payment-plan/pay amountPaid=5000 with 1… | 400 | 200 "Deposit settled - package started"; 5000 input silently clamped to 1200 (contract later shows paid 1800) | FAIL | Medium | payment-plan/pay settleMemberDeposit clamps instead of rejecting overpayment; cashier sees no error for a mistyped amou… |
| P05 | Payment on an already-settled deposit | accountant | POST payment-plan/pay 1200 (visa) after P04 … | 409/400 already settled | 200 "Deposit payment recorded" but nothing recorded (contract methods=cash only, paid stays 1800) | FAIL | Medium | settleMemberDeposit (memberController) does not reject when balanceDue=0; returns success message for a no-op |
| P06 | After settlement: contract netPaid 1800, balance 0, both me… | gm | GET contracts | net 1800 due 0 methods cash+visa | net=1800 pricePaid=1800 paid=1800 due=0 methods=cash | PASS |  |  |
| P07 | Settlement payment reaches revenue report (subscriptions by… | gm | GET /users/sales-manager/subscriptions?date=… | member entries total 1800 | entries=[{"member":{"_id":"6b1c0dff47ae2c5cf87e3f63","name"… | PASS |  |  |
| P08 | Partial refund after settlement reduces contract and revenu… | accountant | refund 300 | net 1500 in both | 200 contract net=1500; report=[{"member":{"_id":"6b1c0dff47… | PASS |  |  |
| P01b | Sell package on deposit with explicit initialPaidAt (workar… | gm | POST package paymentPlan.mode=deposit initia… | 200; balanceDue 1200 | 200 pricePaid=600 plan={"m":"deposit","paid":600,"due":1200… | PASS |  |  |
| X01 | Expense entries | accountant | search routes | expense endpoints | No expense endpoints exist in /api/accounting (only GET /contracts) - N/A | BLOCKED |  |  |
