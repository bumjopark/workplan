# Moa user guide

English · [한국어](USAGE.md)

Try dragging a task bar or editing the work breakdown structure (WBS) in the [public demo](https://moa.coco-ai.shop/demo). Your edits stay in the browser tab and reset when you refresh. To keep your team's work, create a workspace on your own server using the [deployment guide](DEPLOYMENT.en.md).

## Create your first schedule

1. Open your installation's URL and sign in with the owner password. Under **첫 워크스페이스** (First workspace), enter a workspace name and select **워크스페이스 만들기** (Create workspace).
2. Open **일정표 메뉴** (Schedule menu) → **팀원 관리** (Manage team members) to add the people who will do the work. Select **업무 추가** (Add task) and enter a task name. To add several tasks at once, choose **여러 개 붙여넣기** (Paste multiple tasks) and enter one name per line.
3. Select **배정** (Assign) on a task and choose an assignee and a number of working days. Unassigned tasks stay in the list. Once you assign a task, a bar appears alongside it on the timeline.
4. On the **일 단위** (Day) scale, drag a bar to move it or drag an edge to change its duration. Just after saving, select **되돌리기** (Undo) or press Ctrl/Cmd+Z to undo your change.

## Share a workspace with your team

| Role | What they can do | How to get access |
| --- | --- | --- |
| Installation owner | Create and delete workspaces, edit them, configure sharing, and manage baselines | Sign in at the installation URL with the owner password. |
| Team editor | View and edit the workspace's schedule, WBS, staffing, and effort | Open the schedule share link and enter the workspace's **편집 비밀번호** (Editing password). When **편집 시작** (Start editing) becomes available, select it. |
| Viewer | View the workspace's current data | Open the schedule share link. |

As the owner, open **공유** (Share) in the workspace, create a link, and send it to the team. Send the editing password separately to the people who need it. Once authenticated, a browser can edit that workspace for up to 30 days. On a shared device, select **편집 잠그기** (Lock editing) when you finish. Replacing or disabling the link, or changing the editing password, revokes existing editor sessions.

## Adjust schedules and record time off

- To change **one task**, open its bar or its task details. If the assignees work on it at different times, check whose assignment you are editing.
- To **push back assignments from a given date**, open **일정 조정** (Adjust schedule) in the toolbar, select the people affected, and choose **전체 미루기** (Push all assignments back). To keep a period free of new work, choose **비워 두기** (Reserve time). Hatching at the top of the timeline marks the reserved period. If a task spans the gap, the hatching also appears on its bar.
- **휴가 등록** (Record leave) applies to individuals. Choosing **휴일** (Day off) in a date header gives the whole team the day off. To keep existing assignments on a person's leave day, clear **휴가에 맞춰 일정 자동 조정** (Automatically adjust the schedule for leave). The leave is then marked **일정 유지** (Keep schedule).
- Under **시간 눈금** (Time scale), choose **주** (Week), **월** (Month), or **분기** (Quarter) for an overview of a long project. Select a bar or milestone to see task details. Use the day scale to drag dates directly. Adjusting schedules or recording leave switches the timeline to days so you can select dates.

## WBS and task hierarchy

The **일정** (Schedule) and **WBS** views show the same tasks. Organize tasks and subtasks under categories. Drag a handle to reorder them, or set **상위 업무** (Parent task) in the task details. WBS numbers follow the display order. For an identifier that stays the same when tasks move, use **업무 코드** (Task code).

In the WBS table, you can edit **업무명** (Task name), **상태** (Status), **진행률** (Progress), **책임** (Owner), **산출물** (Deliverable), and **완료 기준** (Acceptance criteria). Click a cell or press Enter or F2 to edit it. Press Enter to save or Esc to cancel. When two people edit different cells, Moa keeps both changes. If edits to the same cell conflict, the recovery screen lets you review the current value alongside your input.

Summary tasks take their dates and progress from their subtasks. When you create an ordinary task as the first subtask of an assigned task, it keeps the name you enter and inherits the parent's assignments. If you move an existing task under the assigned task or add a milestone there, Moa creates a separate subtask with the parent's name to hold the assignments. A **마일스톤** (Milestone) has a single date, no assignee, and no duration. It appears as a diamond on the schedule.

## Read staffing and effort

Use **일별 시간** (Daily hours) to see each person's assignments and spot days marked **초과** (Over capacity) or **미정** (Unknown). With the default eight-hour workday, a 50% allocation means four hours a day. Overlapping assignments with no allocation percentage appear as unknown. Enter the person's working hours and each task's allocation percentage, then select **투입량 저장** (Save allocations). Assignments kept on a leave day appear as over capacity because the person has zero hours available.

**월별 M/M** (Monthly person-months) divides assigned hours by the project's hours per person-month. At the default of 160 hours, 80 hours is 0.500 M/M. Change the conversion in **프로젝트 설정** (Project settings). A cell with unknown allocations also shows the confirmed amount. Totals include only confirmed hours. Switch between **사람별** (By person) and **업무별** (By task), or download the current period as an Excel workbook.

## Excel, CSV, and baselines

- Export to Excel from **일정** to get a schedule with dates and bars through the last scheduled task. Use CSV when you need the data as rows.
- Under **WBS**, choose **엑셀 WBS 가져오기** (Import WBS from Excel) and select an XLSX file or a CSV encoded in UTF-8 or CP949. Check the sheet, header row, and column mapping. Preview the tasks and assignees Moa will add and the dates it calculates. The file limit is 10 MB, with up to 5,000 data rows per sheet. A task name column is required. When a task matches an existing task by its full name path, the import fills only empty owner, deliverable, acceptance criteria, and **메모** (Notes) fields. You can undo an entire import in one step.
- Under **WBS** → **기준선** (Baseline), name and save a snapshot of the current task definitions, dates, and effort. Later, you can compare it with the current schedule, export it to Excel, or share a link to the baseline itself. A public baseline shows the values at the time it was saved. Schedule and baseline sharing are managed independently.
- If your installation has archived documents, the owner can open **이전 WBS 문서** (Legacy WBS documents) or **이전 공수 문서** (Legacy effort documents) at the bottom of the corresponding tab. The archived documents are read-only. To apply selected rows from a legacy WBS to the current schedule, review the preview first.

## Back up or delete a workspace

To move **one schedule board**, download its JSON from **일정** (Schedule) → **내보내기** (Export) → **일정 전체 데이터 백업** (Back up all schedule data). In the destination workspace, open **일정표 메뉴** (Schedule menu) → **프로젝트 설정** (Project settings) → **데이터 관리** (Data management) → **백업 불러오기** (Restore backup) and select the file. To recover baselines, history, and sharing settings as well, back up the installation's database.

To delete a workspace, open **내 공간** (My workspaces), select the trash icon in the card's top-right corner (**워크스페이스 삭제**, Delete workspace), and enter its name to confirm. Deleting it removes its schedule, history, baselines, and share links. For full backup and restore instructions, see the [deployment guide](DEPLOYMENT.en.md).
