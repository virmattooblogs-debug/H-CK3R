import { useEffect, useState } from 'react'
import ClassForm from './ClassForm.jsx'

// Change this list to add or remove days.
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const STORAGE_KEY = 'timetable-classes'

function loadClasses() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

export default function App() {
  const [classes, setClasses] = useState(loadClasses)
  const [editing, setEditing] = useState(null)

  // Save to the browser every time the classes change.
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(classes))
  }, [classes])

  // Returns an error message, or null if the class was saved.
  function saveClass(entry) {
    if (entry.end <= entry.start) return 'The end time must be after the start time.'

    const clash = classes.find(
      (c) =>
        c.id !== editing?.id &&
        c.day === entry.day &&
        entry.start < c.end &&
        c.start < entry.end,
    )
    if (clash) return `This clashes with ${clash.subject} (${clash.start}–${clash.end}).`

    if (editing) {
      setClasses(classes.map((c) => (c.id === editing.id ? { ...entry, id: c.id } : c)))
    } else {
      setClasses([...classes, { ...entry, id: crypto.randomUUID() }])
    }
    setEditing(null)
    return null
  }

  function deleteClass(entry) {
    if (!window.confirm(`Delete ${entry.subject} on ${entry.day}?`)) return
    setClasses(classes.filter((c) => c.id !== entry.id))
    if (editing?.id === entry.id) setEditing(null)
  }

  return (
    <main>
      <h1>My Timetable</h1>

      {/* The key resets the form whenever a different class is being edited. */}
      <ClassForm
        key={editing?.id ?? 'new'}
        days={DAYS}
        editing={editing}
        onSave={saveClass}
        onCancel={() => setEditing(null)}
      />

      <div className="week">
        {DAYS.map((day) => {
          const todays = classes
            .filter((c) => c.day === day)
            .sort((a, b) => a.start.localeCompare(b.start))

          return (
            <section key={day} className="day">
              <h2>{day}</h2>
              {todays.length === 0 && <p className="empty">No classes</p>}
              {todays.map((c) => (
                <article key={c.id} className="card" style={{ borderLeftColor: c.color }}>
                  <strong>{c.subject}</strong>
                  <span>{c.start}–{c.end}</span>
                  {c.room && <span>{c.room}</span>}
                  <div className="actions">
                    <button type="button" aria-label={`Edit ${c.subject}`} onClick={() => setEditing(c)}>
                      Edit
                    </button>
                    <button type="button" aria-label={`Delete ${c.subject}`} onClick={() => deleteClass(c)}>
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </section>
          )
        })}
      </div>
    </main>
  )
}
