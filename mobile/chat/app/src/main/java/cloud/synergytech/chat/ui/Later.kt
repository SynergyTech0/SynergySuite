package cloud.synergytech.chat.ui

import android.text.format.DateFormat
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cloud.synergytech.chat.AppModel
import cloud.synergytech.chat.data.Kept
import cloud.synergytech.chat.data.instant
import cloud.synergytech.ui.LoadingState
import cloud.synergytech.ui.SectionHeader
import cloud.synergytech.ui.SynergyListRow
import java.time.DayOfWeek
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.temporal.TemporalAdjusters

private fun nine(date: LocalDate, zone: ZoneId): Instant = date.atTime(9, 0).atZone(zone).toInstant()

fun tomorrow(now: ZonedDateTime): Instant = nine(now.toLocalDate().plusDays(1), now.zone)

fun sendTimes(now: ZonedDateTime): List<Pair<String, Instant>> =
    listOf("Tomorrow at 9:00" to tomorrow(now), "Monday at 9:00" to nine(now.toLocalDate().with(TemporalAdjusters.next(DayOfWeek.MONDAY)), now.zone)).distinctBy { it.second }

fun remindTimes(now: ZonedDateTime): List<Pair<String, Instant>> =
    listOf("In 20 minutes" to now.plusMinutes(20).toInstant(), "In 1 hour" to now.plusHours(1).toInstant(), "Tomorrow at 9:00" to tomorrow(now))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WhenSheet(title: String, times: List<Pair<String, Instant>>, close: () -> Unit, pick: (Instant) -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    if (choosing) return MomentDialog(close) { close(); pick(it) }
    ModalBottomSheet(close) {
        Column(Modifier.padding(bottom = 24.dp)) {
            Text(title, Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.titleLarge)
            for ((label, at) in times) SynergyListRow(label, subtitle = moment(at), leading = { Icon(Icons.Outlined.Schedule, null) }, onClick = { close(); pick(at) })
            SynergyListRow("Choose a date and time", leading = { Icon(Icons.Outlined.CalendarMonth, null) }, onClick = { choosing = true })
        }
    }
}

private object FromToday : SelectableDates {
    override fun isSelectableDate(utcTimeMillis: Long) = !dateOf(utcTimeMillis).isBefore(LocalDate.now())
    override fun isSelectableYear(year: Int) = year in LocalDate.now().year..LocalDate.now().year + 1
}

private fun dateOf(millis: Long) = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MomentDialog(close: () -> Unit, done: (Instant) -> Unit) {
    val dates = rememberDatePickerState(LocalDate.now().plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(), selectableDates = FromToday)
    var date by remember { mutableStateOf<LocalDate?>(null) }
    val day = date
    if (day == null) DatePickerDialog(
        close, { TextButton({ date = dates.selectedDateMillis?.let(::dateOf) }, enabled = dates.selectedDateMillis != null) { Text("Next") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    ) { DatePicker(dates) }
    else ClockDialog(LocalTime.of(9, 0), close) { done(day.atTime(it).atZone(ZoneId.systemDefault()).toInstant()) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClockDialog(at: LocalTime, close: () -> Unit, done: (LocalTime) -> Unit) {
    val state = rememberTimePickerState(at.hour, at.minute, DateFormat.is24HourFormat(LocalContext.current))
    AlertDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ done(LocalTime.of(state.hour, state.minute)) }) { Text("Set time") } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        text = { Column(Modifier.verticalScroll(rememberScrollState())) { TimePicker(state) } },
    )
}

private fun place(kind: String, name: String?, with: String?) = if (kind == "dm") with ?: "You" else "#$name"

private fun place(m: Kept) = place(m.kind, m.channelName, m.with)

private fun brief(body: String) = plainText(body).replace('\n', ' ').take(240)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LaterScreen(model: AppModel) {
    val later = model.later
    LaunchedEffect(model.home?.basics) { model.loadLater(false) }
    fun open(m: Kept) = model.openById(m.channelId, m.messageId, m.parentId)
    Scaffold(topBar = {
        TopAppBar({ Text("Later") }, navigationIcon = { IconButton({ model.browsingLater = false }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") } })
    }) { space ->
        if (later == null) return@Scaffold LoadingState("Opening Later", Modifier.padding(space))
        PullToRefreshBox(false, { model.loadLater(false) }, Modifier.padding(space)) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
                head("Reminders", if (later.reminders.isEmpty()) "No reminders. Hold a message and choose Remind me about this." else null)
                items(later.reminders, { "r${it.id}" }) { r ->
                    val about = r.message
                    Entry(
                        r.note.ifBlank { about?.let { brief(it.body) } ?: "The message isn't there any more." },
                        listOfNotNull(if (r.due) "Due since ${moment(r.dueAt)}" else "At ${moment(r.dueAt)}", about?.let { "${it.author} in ${place(it)}" }).joinToString(" · "),
                        r.due, if (about == null) null else ({ open(about) }),
                    ) { TextButton({ model.forget(r) }) { Text(if (r.due) "Done" else "Cancel reminder") } }
                }
                head("Scheduled", if (later.scheduled.isEmpty()) "Nothing is waiting to be sent." else null)
                items(later.scheduled, { "s${it.id}" }) { s ->
                    val failed = s.state == "failed"
                    Entry(
                        brief(s.body),
                        listOf(if (failed) "Not sent: ${s.problem ?: "it couldn't be sent."}" else if (s.state == "sending") "Sending now" else "At ${moment(s.sendAt)}", "to ${place(s.kind, s.channelName, s.with)}").joinToString(" · "),
                        failed, { model.openById(s.channelId) },
                    ) {
                        if (s.state != "sending") {
                            TextButton({ model.sendScheduled(s.id) }) { Text(if (failed) "Try again" else "Send now") }
                            TextButton({ model.unschedule(s.id) }) { Text(if (failed) "Delete" else "Cancel message", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
                head("Saved", if (later.saved.isEmpty()) "Nothing saved. Hold a message and choose Save for later." else null)
                items(later.saved, { "m${it.messageId}" }) { m ->
                    Entry(brief(m.body), "${m.author} in ${place(m)} · ${day(m.createdAt)}", false, { open(m) }) { TextButton({ model.save(m.messageId, false) }) { Text("Remove") } }
                }
            }
        }
    }
}

private fun LazyListScope.head(title: String, empty: String?) {
    item { SectionHeader(title, Modifier.padding(16.dp, 20.dp, 16.dp, 0.dp)) }
    if (empty != null) item { Text(empty, Modifier.padding(16.dp, 4.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
}

@Composable
private fun Entry(text: String, under: String, alert: Boolean, open: (() -> Unit)?, actions: @Composable () -> Unit) =
    Column(Modifier.fillMaxWidth().then(if (open != null) Modifier.clickable(onClick = open) else Modifier).padding(top = 8.dp)) {
        Text(text, Modifier.padding(horizontal = 16.dp), maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
        Text(
            under, Modifier.padding(16.dp, 2.dp), style = MaterialTheme.typography.bodySmall,
            color = if (alert) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(Modifier.padding(horizontal = 4.dp)) { actions() }
    }

private val STATUSES = listOf("📅" to "In a meeting", "🚌" to "Commuting", "🤒" to "Out sick", "🌴" to "On vacation", "🏠" to "Working from home")
private val LASTS = listOf(0L to "Don't clear", 30L to "In 30 minutes", 60L to "In 1 hour", 240L to "In 4 hours", 1440L to "In a day", 10080L to "In a week")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StatusSheet(model: AppModel, close: () -> Unit) {
    val me = model.me ?: return
    val set = me.hasStatus()
    var emoji by remember { mutableStateOf(if (set) me.status_emoji.ifEmpty { "💬" } else "💬") }
    var text by remember { mutableStateOf(if (set) me.status_text else "") }
    var lasts by remember { mutableStateOf<Long?>(if (set && me.status_until != null) null else 0) }
    var picking by remember { mutableStateOf(false) }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp), Arrangement.spacedBy(8.dp)) {
            Text("Your status", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.titleLarge)
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
                for ((mark, label) in STATUSES) OutlinedButton({ emoji = mark; text = label }) { Text("$mark $label") }
            }
            Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                OutlinedButton({ picking = !picking }, contentPadding = PaddingValues(12.dp)) { EmojiMark(model, emoji, 22.dp) }
                OutlinedTextField(text, { text = it.take(100) }, Modifier.weight(1f), placeholder = { Text("What's your status?") }, singleLine = true)
            }
            if (picking) EmojiGrid(model) { emoji = it; picking = false }
            Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text("Clear it")
                Pick("At ${me.status_until?.let(::moment).orEmpty()}", LASTS.map { "${it.first}" to it.second }, lasts?.toString()) { lasts = it.toLong() }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), Arrangement.End) {
                if (set) TextButton({ close(); model.setStatus("", "", null) }) { Text("Clear status") }
                TextButton({
                    close()
                    val minutes = lasts
                    model.setStatus(emoji, text, if (minutes == null) instant(me.status_until) else if (minutes == 0L) null else Instant.now() + Duration.ofMinutes(minutes))
                }, enabled = text.isNotBlank()) { Text("Save") }
            }
        }
    }
}

private fun clock(minute: Int) = LocalTime.of(minute / 60, minute % 60).format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))

fun quietLine(until: String?, from: Int?, to: Int?): String {
    val end = instant(until)?.takeIf { it.isAfter(Instant.now()) }
    return if (end != null) "On until ${moment(end)}" else if (from != null && to != null) "Every day, ${clock(from)} to ${clock(to)}" else "Off"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuietSheet(model: AppModel, close: () -> Unit) {
    val me = model.me ?: return
    var choosing by remember { mutableStateOf<String?>(null) }
    val from = me.dnd_from
    val to = me.dnd_to
    ModalBottomSheet(close) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            Text("Do not disturb", Modifier.padding(16.dp, 0.dp, 16.dp, 4.dp), style = MaterialTheme.typography.titleLarge)
            Text("No message alerts on any of your devices. Reminders still come through.", Modifier.padding(16.dp, 0.dp, 16.dp, 8.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val end = instant(me.dnd_until)?.takeIf { it.isAfter(Instant.now()) }
            if (end != null) SynergyListRow("On until ${moment(end)}", trailing = { TextButton({ model.holdAlerts(null) }) { Text("Turn off") } })
            SynergyListRow("For 30 minutes", onClick = { close(); model.holdAlerts(Instant.now() + Duration.ofMinutes(30)) })
            SynergyListRow("For 1 hour", onClick = { close(); model.holdAlerts(Instant.now() + Duration.ofHours(1)) })
            SynergyListRow("Until tomorrow", subtitle = "9:00 in the morning", onClick = { close(); model.holdAlerts(tomorrow(ZonedDateTime.now())) })
            SynergyListRow("Every day", subtitle = "The same hours each day", trailing = { Switch(from != null && to != null, { model.setQuietHours(if (it) 1320 to 420 else null) }) })
            if (from != null && to != null) Row(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                OutlinedButton({ choosing = "from" }) { Text(clock(from)) }
                Text("to")
                OutlinedButton({ choosing = "to" }) { Text(clock(to)) }
            }
        }
    }
    if (from == null || to == null) return
    choosing?.let { end ->
        val now = if (end == "from") from else to
        ClockDialog(LocalTime.of(now / 60, now % 60), { choosing = null }) {
            choosing = null
            val minute = it.hour * 60 + it.minute
            model.setQuietHours(if (end == "from") minute to to else from to minute)
        }
    }
}
