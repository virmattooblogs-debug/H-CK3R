import { useState } from 'react'

export default function ClassForm({ days, editing, onSave, onCancel }) {
  const blank = {
    subject: '',
    day: days[0],
    start: '09:00',
    end: '10:00',
    room: '',
    color: '#2f6fde',
  }
  const [form, setForm] = useState(editing ?? blank)
  const [error, setError] = useState(null)

  function handleChange(event) {
    setForm({ ...form, [event.target.name]: event.target.value })
  }

  function handleSubmit(event) {
    event.preventDefault()
    const subject = form.subject.trim()
    if (!subject) {
      setError('Please enter a subject.')
      return
    }
    const problem = onSave({ ...form, subject, room: form.room.trim() })
    setError(problem)
    // Keep the day and colour so adding several classes is quick.
    if (!problem) setForm({ ...form, subject: '', room: '' })
  }

  return (
    <form onSubmit={handleSubmit}>
      <label>
        Subject
        <input name="subject" value={form.subject} onChange={handleChange} required />
      </label>
      <label>
        Day
        <select name="day" value={form.day} onChange={handleChange}>
          {days.map((day) => (
            <option key={day}>{day}</option>
          ))}
        </select>
      </label>
      <label>
        Start
        <input type="time" name="start" value={form.start} onChange={handleChange} required />
      </label>
      <label>
        End
        <input type="time" name="end" value={form.end} onChange={handleChange} required />
      </label>
      <label>
        Room (optional)
        <input name="room" value={form.room} onChange={handleChange} />
      </label>
      <label>
        Colour
        <input type="color" name="color" value={form.color} onChange={handleChange} />
      </label>
      <button type="submit" className="primary">{editing ? 'Save changes' : 'Add class'}</button>
      {editing && <button type="button" onClick={onCancel}>Cancel</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}
